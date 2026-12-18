import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PASSWORD_MAX, PASSWORD_MIN } from '@dialer/validation';
import { IsEmail, IsIn, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

export class LoginDto {
  @ApiProperty({ example: 'acme', description: 'Tenant slug (or resolved from custom domain by the web app)' })
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/)
  tenant: string;

  @ApiProperty({ example: 'admin@acme.test' })
  @IsEmail()
  @MaxLength(254)
  email: string;

  @ApiProperty()
  @IsString()
  @Length(1, 200)
  password: string;

  @ApiPropertyOptional({ enum: ['cookie', 'body'], description: 'Web uses an httpOnly cookie; desktop requests the token in the body.' })
  @IsOptional()
  @IsIn(['cookie', 'body'])
  refreshTokenDelivery?: 'cookie' | 'body';
}

export class TwoStepLoginDto {
  @ApiProperty({ description: 'The challenge returned by the first step of login' })
  @IsString()
  @Length(20, 600)
  challenge: string;

  @ApiProperty({ description: 'The six-digit code from the authenticator app, or a recovery code' })
  @IsString()
  @Length(6, 20)
  code: string;

  @ApiPropertyOptional({ enum: ['cookie', 'body'] })
  @IsOptional()
  @IsIn(['cookie', 'body'])
  refreshTokenDelivery?: 'cookie' | 'body';
}

export class ChangePasswordDto {
  @ApiProperty() @IsString() @Length(1, 200)
  currentPassword: string;

  @ApiProperty({ minLength: PASSWORD_MIN })
  @IsString()
  @Length(PASSWORD_MIN, PASSWORD_MAX)
  @Matches(/[a-zA-Z]/, { message: 'password must contain a letter' })
  @Matches(/[0-9]/, { message: 'password must contain a digit' })
  newPassword: string;
}

/** Forgot password, for people who use two-step login: the code from their app is the proof. */
export class ResetPasswordDto {
  @ApiProperty() @IsString() @Matches(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/)
  tenant: string;

  @ApiProperty() @IsEmail() @MaxLength(254)
  email: string;

  @ApiProperty({ description: 'The six-digit code from the authenticator app, or a recovery code' })
  @IsString() @Length(6, 20)
  code: string;

  @ApiProperty({ minLength: PASSWORD_MIN })
  @IsString()
  @Length(PASSWORD_MIN, PASSWORD_MAX)
  @Matches(/[a-zA-Z]/, { message: 'password must contain a letter' })
  @Matches(/[0-9]/, { message: 'password must contain a digit' })
  newPassword: string;
}

export class RefreshDto {
  @ApiPropertyOptional({ description: 'Required when not using the refresh cookie' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  refreshToken?: string;

  @ApiPropertyOptional({ enum: ['cookie', 'body'] })
  @IsOptional()
  @IsIn(['cookie', 'body'])
  refreshTokenDelivery?: 'cookie' | 'body';
}
