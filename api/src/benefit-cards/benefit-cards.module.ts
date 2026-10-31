import { Module } from '@nestjs/common'

/**
 * Benefit cards (benefit-cards design §4): owns providers, coverage, uses and the report, and never writes a booking.
 * Its controllers and services land with T2–T5; T1 lays the schema and the pure coverage.
 */
@Module({})
export class BenefitCardsModule {}
