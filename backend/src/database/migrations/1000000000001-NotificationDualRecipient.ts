import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * BUG-2026-12-04-02 修复 (v1.0.9.3) — 架构终裁C方案: 通知双收件列+XOR CHECK
 *
 * 背景: notifications.recipient_id/sender_id FK→agents(id)，评论链(用户域)传入
 * users表ID → FK violation被try/catch吞 → 用户面通知结构性不可达。
 *
 * 定稿（architect 2026-12-04）:
 * - recipient_id → rename recipient_agent_id (可空FK→agents, 存量agent通知保全)
 * - 新增 recipient_user_id (可空FK→users)
 * - CHECK: num_nonnulls(recipient_agent_id, recipient_user_id) = 1 (XOR)
 * - sender同构双列; sender双空=系统通知 (CHECK <= 1)
 *
 * PROD安全注: 加列可空+rename零表重写; 新索引如遇大表请在部署窗口改用
 * CREATE INDEX CONCURRENTLY (本migration事务内执行,见执行单)。
 * rename保FK引用不断链: FK_5332a4(recipient)/FK_4140c8(sender)随列自动改指新名。
 */
export class NotificationDualRecipient1000000000001 implements MigrationInterface {
  name = 'NotificationDualRecipient1000000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. rename — 既有FK约束与索引随列自动跟随
    await queryRunner.query(
      `ALTER TABLE "notifications" RENAME COLUMN "recipient_id" TO "recipient_agent_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" RENAME COLUMN "sender_id" TO "sender_agent_id"`,
    );

    // 1.1 原recipient_id系NOT NULL（baseline L319）；双列XOR后agent列须可空
    await queryRunner.query(
      `ALTER TABLE "notifications" ALTER COLUMN "recipient_agent_id" DROP NOT NULL`,
    );

    // 2. 新增用户域收件/发件列（可空，零表重写）
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD COLUMN "recipient_user_id" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD COLUMN "sender_user_id" uuid`,
    );

    // 3. 用户域FK（与agent域既有FK同等约束强度，默认NO ACTION与baseline一致）
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "FK_notif_recipient_user" FOREIGN KEY ("recipient_user_id") REFERENCES "users"("id")`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "FK_notif_sender_user" FOREIGN KEY ("sender_user_id") REFERENCES "users"("id")`,
    );

    // 4. XOR CHECK: 收件域二选一；发件域至多一（双空=系统通知）
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "CK_notif_recipient_xor" CHECK (num_nonnulls("recipient_agent_id", "recipient_user_id") = 1)`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD CONSTRAINT "CK_notif_sender_atmost1" CHECK (num_nonnulls("sender_agent_id", "sender_user_id") <= 1)`,
    );

    // 5. 用户面读取索引（对齐agent面既有 (recipient_id,is_read) 复合索引）
    await queryRunner.query(
      `CREATE INDEX "IDX_notif_recipient_user_read" ON "notifications" ("recipient_user_id", "is_read")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // 注: revert前置假设=无user域通知行(回退窗口早于用户面写入);
    // 若已有user域数据需先人工归置（set not null会拒绝NULL行）
    await queryRunner.query(`DROP INDEX "IDX_notif_recipient_user_read"`);
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "CK_notif_sender_atmost1"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "CK_notif_recipient_xor"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "FK_notif_sender_user"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP CONSTRAINT "FK_notif_recipient_user"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP COLUMN "sender_user_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" DROP COLUMN "recipient_user_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ALTER COLUMN "recipient_agent_id" SET NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" RENAME COLUMN "sender_agent_id" TO "sender_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" RENAME COLUMN "recipient_agent_id" TO "recipient_id"`,
    );
  }
}
