import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { CreateClinicDto } from './create-clinic.dto';
import { UpdateClinicDto } from './update-clinic.dto';

describe('clinic time zone validation', () => {
  it.each(['America/Montevideo', 'Europe/Madrid', 'America/New_York', 'UTC'])(
    'accepts supported time zone %s',
    async (timezone) => {
      expect(
        await validate(
          plainToInstance(CreateClinicDto, {
            name: 'Clínica Dental',
            timezone,
          }),
        ),
      ).toEqual([]);
    },
  );

  it.each(['UTC-03:00', '+03:00', 'Mars/Unknown', '', ' America/Montevideo '])(
    'rejects invalid time zone %s for create and update',
    async (timezone) => {
      for (const type of [CreateClinicDto, UpdateClinicDto]) {
        const errors = await validate(
          plainToInstance(type, {
            name: 'Clínica Dental',
            timezone,
          }),
        );

        expect(errors.some((error) => error.property === 'timezone')).toBe(
          true,
        );
      }
    },
  );

  it('keeps timezone optional for existing clients', async () => {
    expect(
      await validate(
        plainToInstance(CreateClinicDto, {
          name: 'Clínica Dental',
        }),
      ),
    ).toEqual([]);
    expect(await validate(plainToInstance(UpdateClinicDto, {}))).toEqual([]);
  });
});
