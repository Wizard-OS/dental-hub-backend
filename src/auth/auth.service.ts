import { promises as fs } from 'fs';

import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';

import type { Request } from 'express';
import { Repository } from 'typeorm';

import { ClinicMembership } from '../clinic-memberships/entities/clinic-membership.entity';
import { validateAndNormalizeUploadedFile } from '../common/files/upload-validation';
import { apiMessage } from '../common/i18n/api-message';
import { ProfessionalSpecialty } from '../professional-specialties/entities/professional-specialty.entity';
import { UserStorageIntegration } from '../storage/entities/user-storage-integration.entity';
import { StorageIntegrationStatus } from '../storage/interfaces/storage-integration-status.enum';
import { buildSessionMetadata } from '../user-sessions/device-metadata.util';
import { UserSessionsService } from '../user-sessions/user-sessions.service';

import type { AuthSecurityTransactionPort } from './application/ports/auth-security-transaction.port';
import { AUTH_SECURITY_TRANSACTION } from './application/ports/auth-security-transaction.port';
import {
  ChangePasswordDto,
  CreateUserDto,
  ForgotPasswordDto,
  LoginUserDto,
  ResetPasswordDto,
  UpdateProfileDto,
  VerifyOtpDto,
} from './dto';
import { User } from './entities/user.entity';
import { JwtPayload } from './interfaces';
import { PasswordResetService } from './password-reset.service';
import { PasswordHasherService } from './services/password-hasher.service';

@Injectable()
export class AuthService {
  private readonly logger = new Logger('AuthService');

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(ClinicMembership)
    private readonly clinicMembershipRepository: Repository<ClinicMembership>,
    @InjectRepository(ProfessionalSpecialty)
    private readonly specialtyRepository: Repository<ProfessionalSpecialty>,
    private readonly jwtService: JwtService,
    private readonly userSessionsService: UserSessionsService,
    private readonly passwordHasher: PasswordHasherService,
    @Inject(AUTH_SECURITY_TRANSACTION)
    private readonly securityTransactions: AuthSecurityTransactionPort,
    private readonly passwordReset: PasswordResetService,
  ) {}

  async create(createUserDto: CreateUserDto, request?: Request) {
    try {
      const { password, ...userData } = createUserDto;

      const user = this.userRepository.create({
        ...userData,
        password: await this.passwordHasher.hash(password),
      });

      await this.userRepository.save(user);
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { password: _, ...userWithoutPassword } = user;
      const session = await this.userSessionsService.createSession(
        user.id,
        request ? buildSessionMetadata(request) : {},
      );

      return this.buildAuthResponse(userWithoutPassword as User, session.id);
    } catch (error) {
      this.handleDBErrors(error);
    }
  }

  async login(loginUserDto: LoginUserDto, request?: Request) {
    const { password, email } = loginUserDto;

    const user = await this.userRepository.findOne({
      where: { email: email.toLowerCase().trim() },
      select: {
        id: true,
        email: true,
        password: true,
        firstName: true,
        lastName: true,
        isActive: true,
        roles: true,
        phone: true,
        birthDate: true,
        professionalLicenseNumber: true,
        professionalSpecialtyId: true,
        rut: true,
        profilePhotoUrl: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!user || !user.isActive)
      throw new UnauthorizedException(
        apiMessage('api.messages.credentials_are_not_valid'),
      );

    const session = await this.createLoginSession(
      user.id,
      password,
      request ? buildSessionMetadata(request) : {},
    );

    return this.buildAuthResponse(user, session.id);
  }

  async checkAuthStatus(user: User) {
    return this.buildAuthResponse(user, this.requireCurrentSessionId(user));
  }

  async updateProfilePhoto(
    user: User,
    file: Express.Multer.File,
    baseUrl: string,
  ) {
    if (!file) {
      throw new BadRequestException(
        apiMessage('api.messages.no_file_uploaded'),
      );
    }

    try {
      await validateAndNormalizeUploadedFile(file, ['image']);
    } catch (error) {
      await fs.unlink(file.path).catch(() => undefined);

      throw error;
    }

    const profilePhotoUrl = `${baseUrl}/uploads/profile-photos/${file.filename}`;

    await this.userRepository.update(user.id, { profilePhotoUrl });

    const updatedUser = await this.userRepository.findOne({
      where: { id: user.id },
    });

    if (!updatedUser) {
      throw new InternalServerErrorException(
        apiMessage('api.messages.user_not_found'),
      );
    }

    return this.buildAuthResponse(
      updatedUser,
      this.requireCurrentSessionId(user),
    );
  }

  async updateProfile(user: User, updateProfileDto: UpdateProfileDto) {
    const { email, birthDate, professionalSpecialtyId, ...rest } =
      updateProfileDto;

    if (email && email !== user.email) {
      const existing = await this.userRepository.findOne({
        where: { email: email.toLowerCase().trim() },
      });

      if (existing && existing.id !== user.id) {
        throw new BadRequestException(
          apiMessage('api.messages.email_already_in_use'),
        );
      }
    }

    if (professionalSpecialtyId) {
      const specialty = await this.specialtyRepository.findOne({
        where: { id: professionalSpecialtyId, isActive: true },
      });

      if (!specialty) {
        throw new BadRequestException(
          apiMessage('api.messages.professional_specialty_is_not_valid'),
        );
      }
    }

    await this.userRepository.update(user.id, {
      ...rest,
      ...(email ? { email: email.toLowerCase().trim() } : {}),
      ...(birthDate ? { birthDate: new Date(birthDate) } : {}),
      ...(professionalSpecialtyId ? { professionalSpecialtyId } : {}),
    });

    const updatedUser = await this.userRepository.findOne({
      where: { id: user.id },
    });

    if (!updatedUser) {
      throw new InternalServerErrorException(
        apiMessage('api.messages.user_not_found_after_update'),
      );
    }

    return this.buildAuthResponse(
      updatedUser,
      this.requireCurrentSessionId(user),
    );
  }

  async changePassword(user: User, changePasswordDto: ChangePasswordDto) {
    const { currentPassword, newPassword } = changePasswordDto;

    const newPasswordHash = await this.passwordHasher.hash(newPassword);
    const sessionId = this.requireCurrentSessionId(user);

    await this.securityTransactions.withLockedAccountById(
      user.id,
      async (lockedAccount) => {
        const account = lockedAccount?.account;

        if (
          !lockedAccount ||
          !account?.password ||
          !(await this.passwordHasher.compare(
            currentPassword,
            account.password,
          ))
        ) {
          throw new UnauthorizedException(
            apiMessage('api.messages.current_password_is_incorrect'),
          );
        }

        await lockedAccount.update({
          password: newPasswordHash,
        });

        await lockedAccount.revokeSessions(sessionId);
      },
    );

    return {
      message: apiMessage('api.messages.password_changed_successfully'),
      token: this.getJwtToken({
        id: user.id,
        sessionId,
      }),
    };
  }

  async getProfile(user: User) {
    const fullUser = await this.userRepository.findOne({
      where: { id: user.id },
    });

    if (!fullUser) {
      throw new InternalServerErrorException(
        apiMessage('api.messages.user_not_found'),
      );
    }

    return this.buildAuthResponse(fullUser, this.requireCurrentSessionId(user));
  }

  logout(user: User) {
    return this.userSessionsService.revokeCurrentSession(
      user.id,
      this.requireCurrentSessionId(user),
    );
  }

  async deleteAccount(user: User) {
    const currentSessionId = this.requireCurrentSessionId(user);

    await this.userRepository.manager
      .getRepository(UserStorageIntegration)
      .update(
        { userId: user.id },
        {
          status: StorageIntegrationStatus.DISCONNECTED,
          encryptedAccessToken: null,
          encryptedRefreshToken: null,
          tokenExpiresAt: null,
        },
      );

    await this.userRepository.update(user.id, {
      isActive: false,
      passwordResetOtpHash: null,
      passwordResetOtpExpiresAt: null,
      passwordResetOtpUsedAt: null,
      passwordResetOtpAttemptCount: 0,
      passwordResetOtpLockedUntil: null,
    });

    await this.userSessionsService.revokeAllOtherSessions(
      user.id,
      currentSessionId,
    );

    await this.userSessionsService.revokeCurrentSession(
      user.id,
      currentSessionId,
    );

    return { message: apiMessage('api.messages.account_deleted_successfully') };
  }

  private getJwtToken(payload: JwtPayload) {
    return this.jwtService.sign(payload);
  }

  private async createLoginSession(
    userId: string,
    password: string,
    metadata: ReturnType<typeof buildSessionMetadata> | Record<string, never>,
  ) {
    return this.securityTransactions.withLockedAccountById(
      userId,
      async (lockedAccount) => {
        const user = lockedAccount?.account;

        if (
          !lockedAccount ||
          !user?.password ||
          !user.isActive ||
          !(await this.passwordHasher.compare(password, user.password))
        ) {
          throw new UnauthorizedException(
            apiMessage('api.messages.credentials_are_not_valid'),
          );
        }

        return { id: await lockedAccount.createSession(metadata) };
      },
    );
  }

  private async buildAuthResponse(user: User, sessionId: string) {
    const userWithoutPassword = { ...user } as Partial<User>;

    delete userWithoutPassword.password;
    delete userWithoutPassword.googleSubject;
    delete userWithoutPassword.googleEmail;

    const credentials = await this.userRepository.findOne({
      where: { id: user.id },
      select: { id: true, password: true },
    });

    return {
      ...userWithoutPassword,
      hasPassword: Boolean(credentials?.password),
      memberships: await this.getActiveMemberships(user.id),
      token: this.getJwtToken({ id: user.id, sessionId }),
    };
  }

  private requireCurrentSessionId(user: User) {
    if (!user.currentSessionId) {
      throw new UnauthorizedException(
        apiMessage('api.messages.session_not_valid'),
      );
    }

    return user.currentSessionId;
  }

  private async getActiveMemberships(userId: string) {
    const memberships = await this.clinicMembershipRepository.find({
      where: { userId, isActive: true, clinic: { isActive: true } },
      relations: { clinic: true },
      order: { createdAt: 'ASC' },
    });

    return memberships.map((membership) => ({
      clinicId: membership.clinicId,
      clinicName: membership.clinic.name,
      clinicCountryCode: membership.clinic.countryCode,
      clinicCountryName: membership.clinic.countryName,
      clinicCurrency: membership.clinic.currency,
      clinicCallingCodes: membership.clinic.callingCodes,
      clinicDefaultCallingCode: membership.clinic.defaultCallingCode,
      membershipId: membership.id,
      role: membership.role,
      permissionsJson: membership.permissionsJson ?? {},
    }));
  }

  private handleDBErrors(error: unknown): never {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '23505'
    ) {
      throw new BadRequestException(
        apiMessage('api.messages.duplicate_record'),
      );
    }

    const errorCode =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'string'
        ? error.code
        : 'unknown';

    this.logger.error(`Database operation failed (code: ${errorCode})`);

    throw new InternalServerErrorException(
      apiMessage('api.messages.please_check_server_logs'),
    );
  }

  forgotPassword(forgotPasswordDto: ForgotPasswordDto) {
    return this.passwordReset.forgotPassword(forgotPasswordDto);
  }

  verifyOtp(verifyOtpDto: VerifyOtpDto) {
    return this.passwordReset.verifyOtp(verifyOtpDto);
  }

  resetPassword(resetPasswordDto: ResetPasswordDto) {
    return this.passwordReset.resetPassword(resetPasswordDto);
  }
}
