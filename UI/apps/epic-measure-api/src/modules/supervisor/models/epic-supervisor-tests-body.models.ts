import { Injectable, ValidationPipe } from '@nestjs/common'
import { EpicSupervisorTestsRequestDto } from 'epic/entities'


/**
 * `@Body(EpicSupervisorTestsBodyPipe)` of `POST /supervisor/tests/run` and `.../cancel`: the body checked as an
 * `EpicSupervisorTestsRequestDto` (`testIds`: 1 to 100 different integers from 1 to 2147483647, the value of the JSON),
 * and **no other key** (`forbidNonWhitelisted`: `property <key> should not exist`); `400` with the usual list of messages
 * of the `ValidationPipe` else, before anything is sent. One message per key (`stopAtFirstError`).
 *
 * The global `ValidationPipe` (`whitelist` without `forbidNonWhitelisted`) would drop another key in silence before a
 * pipe of the route could see it; so the body param of the route is typed with the plain type
 * (`EpicSupervisorTestsRequest`, whose metatype is `Object`), which the global pipe passes on as it came, and this pipe
 * names the DTO itself (`expectedType`).
 */
@Injectable()
export class EpicSupervisorTestsBodyPipe extends ValidationPipe {

    constructor() {
        super({
            expectedType: EpicSupervisorTestsRequestDto,
            whitelist: true,
            forbidNonWhitelisted: true,
            stopAtFirstError: true,
            transform: true,
        })
    }

}
