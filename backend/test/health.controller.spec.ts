import { Test, TestingModule } from '@nestjs/testing';
import { HealthController } from '../src/health.controller';

describe('HealthController', () => {
  let controller: HealthController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
    }).compile();

    controller = module.get<HealthController>(HealthController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should_return_ok_status_when_check_is_called', () => {
    const result = controller.check();
    expect(result.status).toBe('ok');
  });

  it('should_return_valid_iso_timestamp_when_check_is_called', () => {
    const result = controller.check();
    expect(result.timestamp).toBe(new Date(result.timestamp).toISOString());
  });

  it('should_return_numeric_uptime_when_check_is_called', () => {
    const result = controller.check();
    expect(typeof result.uptime).toBe('number');
    expect(result.uptime).toBeGreaterThanOrEqual(0);
  });

  it('should_return_version_info_when_check_is_called', () => {
    const result = controller.check();
    expect(typeof result.version).toBe('string');
    expect(result.version.length).toBeGreaterThan(0);
  });
});
