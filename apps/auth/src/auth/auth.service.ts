import {
  Injectable,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { DatabaseService } from '@shopflow/common';
import {
  AuthResponseDto,
  JwtPayload,
  LoginDto,
  RegisterDto,
} from '@shopflow/contracts';

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  roles: string[];
  created_at: Date;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly jwtService: JwtService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthResponseDto> {
    const normalizedEmail = dto.email.trim().toLowerCase();

    const existing = await this.db.query<UserRow>(
      'SELECT id FROM users WHERE email = $1',
      [normalizedEmail],
    );
    if ((existing.rowCount ?? 0) > 0) {
      throw new ConflictException('Email is already registered');
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const roles = ['customer'];

    const inserted = await this.db.query<UserRow>(
      `INSERT INTO users (email, password_hash, roles)
       VALUES ($1, $2, $3)
       RETURNING id, email, roles`,
      [normalizedEmail, passwordHash, roles],
    );

    const user = inserted.rows[0];
    const accessToken = this.signToken(user.id, user.email, user.roles);

    return {
      accessToken,
      userId: user.id,
    };
  }

  async login(dto: LoginDto): Promise<AuthResponseDto> {
    const normalizedEmail = dto.email.trim().toLowerCase();

    const result = await this.db.query<UserRow>(
      'SELECT id, email, password_hash, roles FROM users WHERE email = $1',
      [normalizedEmail],
    );

    const user = result.rows[0];
    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const valid = await bcrypt.compare(dto.password, user.password_hash);
    if (!valid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const accessToken = this.signToken(user.id, user.email, user.roles);

    return {
      accessToken,
      userId: user.id,
    };
  }

  private signToken(userId: string, email: string, roles: string[]): string {
    const payload: JwtPayload = {
      sub: userId,
      userId,
      email,
      roles,
    };
    return this.jwtService.sign(payload);
  }
}
