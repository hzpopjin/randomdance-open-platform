import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/filters/http-exception.filter';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { SystemLogService } from './modules/system-logs/system-log.service';
import { NestExpressApplication } from '@nestjs/platform-express';
import { UPLOAD_ROOT } from './common/constants/upload';

export async function createApplication() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // A full sheet can contain 200 rows of multilingual titles and aliases.
  app.useBodyParser('json', { limit: '2mb' });

  app.setGlobalPrefix('open/v2');
  app.disable('x-powered-by');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  const systemLogService = app.get(SystemLogService);
  app.useGlobalFilters(new AllExceptionsFilter(systemLogService));
  app.useGlobalInterceptors(new ResponseInterceptor(app.get(Reflector), systemLogService));

  app.useStaticAssets(UPLOAD_ROOT, { prefix: '/uploads' });

  return app;
}

async function bootstrap() {
  const app = await createApplication();
  const port = process.env.PORT || 3002;
  await app.listen(port, process.env.BIND_HOST || '127.0.0.1');
  console.log(`Backend service is running on http://localhost:${port}`);
  console.log(`API base: http://localhost:${port}/open/v2`);
}
if (require.main === module) bootstrap().catch(() => {
  console.error('启动失败，请检查环境配置与数据库连接');
  process.exit(1);
});
