import { ApiProperty } from '@nestjs/swagger'
import { IsString, Length } from 'class-validator'
import { SVT_USER_PASSWORD_MAX_LENGTH, SVT_USER_PASSWORD_MIN_LENGTH, SvtUserPasswordSetRequest } from 'svt-ts-types'

import { TransformKeepPlainValue } from '../../common'


/** The body of `POST /api/users/:id/password`. */
export class EpicUserPasswordSetRequestDto implements SvtUserPasswordSetRequest {

    @ApiProperty({ type: 'string', format: 'password', minLength: SVT_USER_PASSWORD_MIN_LENGTH, maxLength: SVT_USER_PASSWORD_MAX_LENGTH })
    @TransformKeepPlainValue()
    @IsString()
    @Length(SVT_USER_PASSWORD_MIN_LENGTH, SVT_USER_PASSWORD_MAX_LENGTH)
    password: string

}
