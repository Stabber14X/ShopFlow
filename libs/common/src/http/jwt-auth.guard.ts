import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwtService: JwtService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const authHeader: string | undefined = request.headers?.authorization;
    const token = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : undefined;

    if (!token) {
      throw new UnauthorizedException('No token provided');
    }

    try {
      const payload = this.jwtService.verify(token);
      request.user = {
        ...payload,
        sub: payload.sub ?? payload.userId,
        userId: payload.userId ?? payload.sub,
      };
      console.log(
        `[Guard] ${request.correlationId} JWT valid for user ${request.user.sub}`,
      );
      return true;
    } catch {
      throw new UnauthorizedException('Invalid token');
    }
  }
}
