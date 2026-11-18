-- CreateEnum
CREATE TYPE "task_priority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "task_type" AS ENUM ('TASK', 'BUG', 'STORY');

-- DropIndex
DROP INDEX "tasks_project_id_status_idx";

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "due_date" TIMESTAMP(3),
ADD COLUMN     "position" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "priority" "task_priority" NOT NULL DEFAULT 'MEDIUM',
ADD COLUMN     "type" "task_type" NOT NULL DEFAULT 'TASK';

-- Backfill: existing tasks keep their creation order on the board (new tasks are placed after the last one).
UPDATE "tasks" SET "position" = "id" * 1024;

-- CreateIndex
CREATE INDEX "tasks_project_id_status_position_idx" ON "tasks"("project_id", "status", "position");

-- CreateIndex
CREATE INDEX "tasks_project_id_due_date_idx" ON "tasks"("project_id", "due_date");
