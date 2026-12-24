import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';
import { IdentitySession } from './identity-session.entity';
import { User } from '../users/entities/user.entity';
import { JWT_IDENTITY_VERSION, JWT_SCOPE, jwtSecret } from './auth.constants';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private configService: ConfigService,
    @InjectRepository(User)
    private userRepo: Repository<User>,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: jwtSecret(configService.get<string>('JWT_SECRET')),
      algorithms: ['HS256'],
      ...JWT_SCOPE,
    });
  }

  async validate(payload: any) {
    if (payload?.identityVersion !== JWT_IDENTITY_VERSION || !Number.isSafeInteger(payload.sub) || payload.sub <= 0 ||
        typeof payload.jti !== 'string' || !/^[0-9a-f-]{36}$/.test(payload.jti) || !Number.isSafeInteger(payload.exp)) {
      throw new UnauthorizedException('登录凭证已过期，请重新登录');
    }
    const session = await this.userRepo.manager.findOne(IdentitySession, {
      where: { id: payload.jti, user_id: payload.sub, expires_at: MoreThan(new Date()) },
      relations: { user: true },
      select: { id: true, user: { id: true, username: true, role: true, status: true, is_guest: true } },
    });
    const user = session?.user;
    if (!user) throw new UnauthorizedException('用户不存在');
    if (user.status === 0) throw new UnauthorizedException('账号已停用，请联系管理员');
    if (user.is_guest && user.role !== 0) throw new UnauthorizedException('游客账号权限异常');
    return { ticket: session.id, id: user.id, username: user.username, role: user.role, is_guest: user.is_guest, status: user.status };
  }
}
