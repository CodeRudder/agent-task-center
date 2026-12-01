import { Controller, Get } from '@nestjs/common';
import { Public } from './common/decorators/public.decorator';

/**
 * Health check endpoint for container orchestration and monitoring.
 * Publicly accessible (no JWT required) at GET /api/v1/health.
 */
@Controller()
export class HealthController {
  @Public()
  @Get('health')
  check() {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: Math.floor(process.uptime()),
      version: process.env.npm_package_version || 'unknown',
    };
  }
}
