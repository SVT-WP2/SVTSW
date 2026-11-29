import { ApiProperty } from '@nestjs/swagger'
import { IsString, Length } from 'class-validator'
import { SVT_USER_PASSWORD_MAX_LENGTH, SVT_USER_PASSWORD_MIN_LENGTH, SvtAuthPasswordChangeRequest } from 'svt-ts-types'

import { TransformKeepPlainValue } from '../../common'


/** The body of `POST /api/auth/password`. The length of `currentPassword` only bounds the work, as at the log-in. */
export class EpicAuthPasswordChangeRequestDto implements SvtAuthPasswordChangeRequest {

    @ApiProperty({ type: 'string', format: 'password' })
    @TransformKeepPlainValue()
    @IsString()
    @Length(1, SVT_USER_PASSWORD_MAX_LENGTH)
    currentPassword: string

    @ApiProperty({ type: 'string', format: 'password', minLength: SVT_USER_PASSWORD_MIN_LENGTH, maxLength: SVT_USER_PASSWORD_MAX_LENGTH })
    @TransformKeepPlainValue()
    @IsString()
    @Length(SVT_USER_PASSWORD_MIN_LENGTH, SVT_USER_PASSWORD_MAX_LENGTH)
    newPassword: string

}
