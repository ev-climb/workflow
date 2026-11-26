CREATE TABLE "task_repeat_series" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_list_id" uuid NOT NULL,
	"title" text,
	"notes" text,
	"start_day" date NOT NULL,
	"through_day" date,
	"weekdays" text[],
	"start_time" time,
	"end_time" time
);
--> statement-breakpoint
ALTER TABLE "google_tasks" ALTER COLUMN "google_task_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "google_tasks" ADD COLUMN "repeat_series_id" uuid;--> statement-breakpoint
ALTER TABLE "google_tasks" ADD COLUMN "repeat_day" date;--> statement-breakpoint
ALTER TABLE "task_repeat_series" ADD CONSTRAINT "task_repeat_series_task_list_id_google_task_lists_id_fk" FOREIGN KEY ("task_list_id") REFERENCES "public"."google_task_lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_tasks" ADD CONSTRAINT "google_tasks_repeat_series_id_task_repeat_series_id_fk" FOREIGN KEY ("repeat_series_id") REFERENCES "public"."task_repeat_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "google_tasks_repeat_occurrence_key" ON "google_tasks" USING btree ("repeat_series_id","repeat_day");--> statement-breakpoint
ALTER TABLE "google_tasks" ADD CONSTRAINT "google_tasks_origin" CHECK (("google_tasks"."google_task_id" is not null and "google_tasks"."repeat_day" is null)
          or ("google_tasks"."google_task_id" is null and "google_tasks"."repeat_series_id" is not null and "google_tasks"."repeat_day" is not null));