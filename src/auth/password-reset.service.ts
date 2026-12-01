import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { Repository } from 'typeorm';

import { type ApiMessage, apiMessage } from '../common/i18n/api-message';

import type {
  AuthSecurityAccount,
  AuthSecurityTransactionPort,
} from './application/ports/auth-security-transaction.port';
import { AUTH_SECURITY_TRANSACTION } from './application/ports/auth-security-transaction.port';
import { ForgotPasswordDto, ResetPasswordDto, VerifyOtpDto } from './dto';
import { User } from './entities/user.entity';
import { PasswordHasherService } from './services/password-hasher.service';
import { PasswordResetEmailProvider } from './services/password-reset-email.provider';
import { PasswordResetOtpService } from './services/password-reset-otp.service';

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger('AuthService');

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly passwordHasher: PasswordHasherService,
    private readonly passwordResetOtp: PasswordResetOtpService,
    private readonly passwordResetEmail: PasswordResetEmailProvider,
    @Inject(AUTH_SECURITY_TRANSACTION)
    private readonly securityTransactions: AuthSecurityTransactionPort,
  ) {}

  async forgotPassword(forgotPasswordDto: ForgotPasswordDto) {
    const email = forgotPasswordDto.email.toLowerCase().trim();
    const user = await this.userRepository.findOne({
      where: { email },
      select: { id: true, email: true },
    });

    const genericResponse: { message: ApiMessage; devOtp?: string } = {
      message: apiMessage(
        'api.messages.if_the_email_exists_a_password_reset_code_has_been_sent',
      ),
    };

    if (!user) {
      return genericResponse;
    }

    const otp = this.passwordResetOtp.generate();
    const otpHash = await this.passwordHasher.hash(otp);

    await this.securityTransactions.withLockedAccountById(
      user.id,
      async (lockedAccount) => {
        if (!lockedAccount) return;

        const { account } = lockedAccount;
        const lockStillActive =
          account.passwordResetOtpLockedUntil &&
          account.passwordResetOtpLockedUntil.getTime() > Date.now();
        const resetWindowExpired =
          !account.passwordResetOtpExpiresAt ||
          account.passwordResetOtpExpiresAt.getTime() <= Date.now();

        await lockedAccount.update({
          passwordResetOtpHash: otpHash,
          passwordResetOtpExpiresAt: this.passwordResetOtp.expirationFrom(),
          passwordResetOtpUsedAt: null,
          passwordResetOtpAttemptCount:
            resetWindowExpired && !lockStillActive
              ? 0
              : account.passwordResetOtpAttemptCount,
          passwordResetOtpLockedUntil: lockStillActive
            ? account.passwordResetOtpLockedUntil
            : null,
        });
      },
    );

    if (this.passwordResetEmail.configured) {
      try {
        await this.passwordResetEmail.sendCode(email, otp);
      } catch {
        this.logger.error('Password reset email delivery failed');
      }
    }

    if (this.passwordResetOtp.shouldExposeDevOtp()) {
      genericResponse.devOtp = otp;
    }

    return genericResponse;
  }

  async verifyOtp(verifyOtpDto: VerifyOtpDto) {
    const valid = await this.checkPasswordResetOtp(
      verifyOtpDto.email,
      verifyOtpDto.otp,
    );

    if (!valid) this.throwInvalidOtp();

    return { message: apiMessage('api.messages.otp_verified_successfully') };
  }

  async resetPassword(resetPasswordDto: ResetPasswordDto) {
    const passwordHash = await this.passwordHasher.hash(
      resetPasswordDto.newPassword,
    );

    const reset = await this.securityTransactions.withLockedAccountByEmail(
      resetPasswordDto.email,
      async (lockedAccount) => {
        const account = lockedAccount?.account ?? null;

        if (
          !lockedAccount ||
          !(await this.isPasswordResetOtpValid(account, resetPasswordDto.otp))
        ) {
          if (
            lockedAccount &&
            this.canAttemptPasswordResetOtp(lockedAccount.account)
          ) {
            await lockedAccount.update(
              this.passwordResetOtp.nextFailedAttemptState(
                lockedAccount.account.passwordResetOtpAttemptCount,
              ),
            );
          }

          return false;
        }

        await lockedAccount.update({
          password: passwordHash,
          passwordResetOtpHash: null,
          passwordResetOtpExpiresAt: null,
          passwordResetOtpUsedAt: new Date(),
          passwordResetOtpAttemptCount: 0,
          passwordResetOtpLockedUntil: null,
        });

        await lockedAccount.revokeSessions();

        return true;
      },
    );

    if (!reset) this.throwInvalidOtp();

    return { message: apiMessage('api.messages.password_reset_successfully') };
  }

  private async checkPasswordResetOtp(email: string, otp: string) {
    return this.securityTransactions.withLockedAccountByEmail(
      email,
      async (lockedAccount) => {
        const account = lockedAccount?.account ?? null;

        if (
          !lockedAccount ||
          !(await this.isPasswordResetOtpValid(account, otp))
        ) {
          if (
            lockedAccount &&
            this.canAttemptPasswordResetOtp(lockedAccount.account)
          ) {
            await lockedAccount.update(
              this.passwordResetOtp.nextFailedAttemptState(
                lockedAccount.account.passwordResetOtpAttemptCount,
              ),
            );
          }

          return false;
        }

        if (account?.passwordResetOtpAttemptCount) {
          await lockedAccount.update({
            passwordResetOtpAttemptCount: 0,
            passwordResetOtpLockedUntil: null,
          });
        }

        return true;
      },
    );
  }

  private canAttemptPasswordResetOtp(user: AuthSecurityAccount) {
    return Boolean(
      user.passwordResetOtpHash &&
      user.passwordResetOtpExpiresAt &&
      user.passwordResetOtpExpiresAt.getTime() > Date.now() &&
      !user.passwordResetOtpUsedAt &&
      (!user.passwordResetOtpLockedUntil ||
        user.passwordResetOtpLockedUntil.getTime() <= Date.now()),
    );
  }

  private async isPasswordResetOtpValid(
    user: AuthSecurityAccount | null,
    otp: string,
  ) {
    return Boolean(
      user &&
      user.passwordResetOtpHash &&
      user.passwordResetOtpExpiresAt &&
      user.passwordResetOtpExpiresAt.getTime() > Date.now() &&
      !user.passwordResetOtpUsedAt &&
      (!user.passwordResetOtpLockedUntil ||
        user.passwordResetOtpLockedUntil.getTime() <= Date.now()) &&
      (await this.passwordHasher.compare(otp, user.passwordResetOtpHash)),
    );
  }

  private throwInvalidOtp(): never {
    throw new BadRequestException(
      apiMessage('api.messages.invalid_or_expired_otp'),
    );
  }
}
