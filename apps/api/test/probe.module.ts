import { Body, Controller, Get, Module, Post } from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../src/core/auth/access.decorators.js';

/**
 * Contrôleur DE TEST uniquement (jamais importé par l'application) : permet d'exercer
 * la chaîne complète validation / erreurs / limitation de débit de bout en bout.
 */
const echoSchema = z.strictObject({
  name: z.string().min(2).max(50),
  quantity: z.number().int().positive().optional(),
});

@Public()
@Controller({ path: 'probe' })
class ProbeController {
  @Get('ping')
  ping() {
    return { pong: true };
  }

  @Post('echo')
  echo(@Body({ schema: echoSchema }) body: z.infer<typeof echoSchema>) {
    return body;
  }

  @Get('crash')
  crash(): never {
    throw new Error(
      'relation "employee_salaries" does not exist (SELECT * FROM employee_salaries)',
    );
  }
}

@Module({ controllers: [ProbeController] })
export class ProbeModule {}
