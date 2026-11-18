-- CreateEnum
CREATE TYPE "task_link_type" AS ENUM ('BLOCKS', 'DUPLICATES', 'RELATES');

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "parent_id" INTEGER;

-- CreateTable
CREATE TABLE "task_links" (
    "id" SERIAL NOT NULL,
    "from_task_id" INTEGER NOT NULL,
    "to_task_id" INTEGER NOT NULL,
    "type" "task_link_type" NOT NULL,
    "created_by_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "task_links_to_task_id_type_idx" ON "task_links"("to_task_id", "type");

-- CreateIndex
CREATE UNIQUE INDEX "task_links_from_task_id_to_task_id_type_key" ON "task_links"("from_task_id", "to_task_id", "type");

-- CreateIndex
CREATE INDEX "tasks_parent_id_idx" ON "tasks"("parent_id");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_links" ADD CONSTRAINT "task_links_from_task_id_fkey" FOREIGN KEY ("from_task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_links" ADD CONSTRAINT "task_links_to_task_id_fkey" FOREIGN KEY ("to_task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_links" ADD CONSTRAINT "task_links_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
