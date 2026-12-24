import {
  Injectable,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Not, Repository } from 'typeorm';
import { IdentitySession } from './identity-session.entity';
import { isUniqueConstraintError } from '../../common/utils/form-deduplication.util';
import { compare, hash } from 'bcryptjs';
import { randomBytes, randomUUID } from 'crypto';
import { User, UserRole } from '../users/entities/user.entity';
import { RegisterDto, LoginDto, UpdateProfileDto } from './dto/auth.dto';
import { JWT_IDENTITY_VERSION } from './auth.constants';

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User)
    private userRepo: Repository<User>,
    private jwtService: JwtService,
  ) {}

  async register(dto: RegisterDto) {
    const existing = await this.userRepo.findOne({ where: { username: dto.username } });
    if (existing) {
      throw new ConflictException('用户名已被使用');
    }

    const hashedPassword = await this.hashPassword(dto.password);
    const user = this.userRepo.create({
      username: dto.username,
      password: hashedPassword,
      nickname: dto.nickname || dto.username,
      phone: dto.phone || null,
      email: dto.email || null,
      role: UserRole.USER,
    });
    try {
      await this.userRepo.save(user);
    } catch (error) {
      if (isUniqueConstraintError(error)) throw new ConflictException('用户名已被使用');
      throw error;
    }
    return this.generateToken(user);
  }

  async login(dto: LoginDto) {
    const user = await this.userRepo.findOne({ where: { username: dto.username } });
    if (!user || !user.password || user.is_guest) {
      throw new UnauthorizedException('用户名或密码错误');
    }

    const passwordMatched = await this.verifyPassword(dto.password, user.password);
    if (!passwordMatched) {
      throw new UnauthorizedException('用户名或密码错误');
    }

    if (user.status === 0) {
      throw new UnauthorizedException('账号已停用，请联系管理员');
    }

    return this.generateToken(user);
  }

  async getProfile(userId: number) {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('用户不存在');
    return this.serializeUser(user, true);
  }

  async updateProfile(userId: number, dto: UpdateProfileDto, ticket?: string) {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('用户不存在');

    if (dto.nickname !== undefined) user.nickname = dto.nickname;
    if (dto.phone !== undefined) user.phone = dto.phone;
    if (dto.email !== undefined) user.email = dto.email;
    if (dto.password) {
      if (user.is_guest) throw new UnauthorizedException('游客账号不能设置登录密码');
      if (!dto.currentPassword || !await this.verifyPassword(dto.currentPassword, user.password)) {
        throw new BadRequestException('请填写正确的当前密码');
      }
      user.password = await this.hashPassword(dto.password);
    }

    const changes: Partial<User> = { nickname: user.nickname, phone: user.phone, email: user.email };
    if (dto.password) changes.password = user.password;
    await this.userRepo.manager.transaction(async manager => {
      await manager.update(User, { id: userId }, changes);
      if (dto.password) {
        await manager.delete(IdentitySession, { user_id: userId, ...(ticket ? { id: Not(ticket) } : {}) });
      }
    });
    return this.getProfile(userId);
  }

  async logout(userId: number, ticket: string) {
    await this.userRepo.manager.delete(IdentitySession, { id: ticket, user_id: userId });
    return null;
  }

  private async generateToken(user: User) {
    const id = randomUUID();
    const payload = {
      jti: id,
      sub: user.id,
      role: user.role,
      identityVersion: JWT_IDENTITY_VERSION,
    };
    const token = this.jwtService.sign(payload);
    const { exp } = this.jwtService.decode<{ exp: number }>(token);
    if (!Number.isSafeInteger(exp)) throw new Error('登录有效期配置无效');
    const manager = this.userRepo.manager;
    await manager.delete(IdentitySession, { expires_at: LessThan(new Date()) });
    await manager.insert(IdentitySession, { id, user_id: user.id, expires_at: new Date(exp * 1000) });
    return { token, user: this.serializeUser(user) };
  }

  serializeUser(user: User, includeTimestamps = false) {
    return {
      id: user.id,
      username: user.username,
      nickname: user.nickname,
      phone: user.phone,
      email: user.email,
      role: user.role,
      avatar_url: user.avatar_url,
      status: user.status,
      organizer_name: user.organizer_name ?? null,
      ...(includeTimestamps
        ? { created_at: user.created_at, updated_at: user.updated_at }
        : {}),
    };
  }

  private async hashPassword(password: string) {
    if (Buffer.byteLength(password) > 72) throw new BadRequestException('密码不能超过 72 字节');
    return hash(password, 10);
  }

  async guestLogin(body?: { device_id?: string; guest_id?: number; guest_secret?: string }) {
    const hasId = body?.guest_id !== undefined;
    const hasSecret = body?.guest_secret !== undefined;
    if (hasId !== hasSecret) throw new UnauthorizedException('游客凭证不完整');

    if (hasId) {
      const id = body!.guest_id;
      const secret = body!.guest_secret;
      if (!Number.isSafeInteger(id) || id! <= 0 || typeof secret !== 'string' ||
          !/^[a-f0-9]{64}$/.test(secret)) {
        throw new UnauthorizedException('游客凭证无效');
      }
      const user = await this.userRepo.findOne({ where: { id } });
      if (!user || !user.is_guest || user.role !== UserRole.USER ||
          !(await this.verifyPassword(secret, user.password))) {
        throw new UnauthorizedException('游客凭证无效');
      }
      if (user.status === 0) throw new UnauthorizedException('账号已停用，请联系管理员');
      return { ...await this.generateToken(user), guest_id: user.id, guest_secret: secret };
    }

    // Only a server-issued ID and proof can resume a guest account.
    const secret = randomBytes(32).toString('hex');
    const user = this.userRepo.create({
      username: `guest_${randomUUID()}`,
      password: await this.hashPassword(secret),
      nickname: `游客${randomBytes(3).toString('hex')}`,
      role: UserRole.USER,
      is_guest: 1,
    });
    await this.userRepo.save(user);
    return { ...await this.generateToken(user), guest_id: user.id, guest_secret: secret };
  }

  private async verifyPassword(plainPassword: string, storedPassword: string) {
    return Buffer.byteLength(plainPassword) <= 72 && compare(plainPassword, storedPassword);
  }
}
