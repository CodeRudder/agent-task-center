import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from '../src/app.controller';

describe('AppController (health contract)', () => {
  let controller: AppController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
    }).compile();

    controller = module.get<AppController>(AppController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should_return_ok_status_when_health_check_is_called', () => {
    const result = controller.healthCheck();
    expect(result.status).toBe('ok');
  });

  it('should_return_valid_iso_timestamp_when_health_check_is_called', () => {
    const result = controller.healthCheck();
    expect(result.timestamp).toBe(new Date(result.timestamp).toISOString());
  });

  it('should_return_numeric_uptime_when_health_check_is_called', () => {
    const result = controller.healthCheck();
    expect(typeof result.uptime).toBe('number');
    expect(result.uptime).toBeGreaterThanOrEqual(0);
  });
});
