import { Body, Controller, Get, Post, Patch, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { fields } from '../../common/utils/input';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthService } from './auth.service';
import { RegisterDto, LoginDto, UpdateProfileDto } from './dto/auth.dto';

@Controller('identity')
export class AuthController {
  constructor(private authService: AuthService) {}

  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @UseGuards(AuthGuard('jwt'))
  @Post('logout')
  logout(@CurrentUser('id') id: number, @CurrentUser('ticket') ticket: string) {
    return this.authService.logout(id, ticket);
  }

  @Post('guest')
  guestLogin(@Body() body: { guest_id?: number; guest_secret?: string }) {
    fields(body ?? {}, ['guest_id', 'guest_secret']);
    return this.authService.guestLogin(body);
  }

  @UseGuards(AuthGuard('jwt'))
  @Get('profile')
  getProfile(@CurrentUser('id') userId: number) {
    return this.authService.getProfile(userId);
  }

  @UseGuards(AuthGuard('jwt'))
  @Patch('profile')
  updateProfile(@CurrentUser('id') userId: number, @CurrentUser('ticket') ticket: string, @Body() dto: UpdateProfileDto) {
    return this.authService.updateProfile(userId, dto, ticket);
  }
}
