import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * v1.0.13 偏好存表（T1-2；dev1回执 md5 c070f77d，终裁 2026-12-06）
 *
 * user_notification_preferences: 用户级通知偏好，一用户一行（user_id PK）
 * - type_prefs jsonb: 9值开关（与notifications_type_enum九值1:1，白名单在DTO层）
 * - dnd jsonb: {enabled, start HH:mm, end HH:mm, muteHighPriority}；start≠end服务层校验
 * - FK→users ON DELETE CASCADE（用户删号偏好随之清理）
 * - v1.0.13仅存不接生成管道（v1.0.14激活）；GET无行返默认零seed
 *
 * PROD安全注: 单新建表，零既有表改动，零表重写；窗口内事务执行。
 */
export class AddUserNotificationPreferences1000000000002
  implements MigrationInterface
{
  name = 'AddUserNotificationPreferences1000000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "user_notification_preferences" (
        "user_id" uuid NOT NULL,
        "type_prefs" jsonb NOT NULL,
        "dnd" jsonb NOT NULL,
        "created_at" timestamp WITHOUT time zone NOT NULL DEFAULT now(),
        "updated_at" timestamp WITHOUT time zone NOT NULL DEFAULT now(),
        CONSTRAINT "PK_user_notification_preferences" PRIMARY KEY ("user_id"),
        CONSTRAINT "FK_user_notif_pref_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "user_notification_preferences"`);
  }
}
