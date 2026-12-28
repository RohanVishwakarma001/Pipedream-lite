ALTER TABLE "workspaces" RENAME COLUMN "gstin" TO "tax_id";--> statement-breakpoint
ALTER TABLE "workspaces" RENAME COLUMN "razorpay_subscription_id" TO "billing_subscription_id";--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "billing_provider" text;--> statement-breakpoint
UPDATE "workspaces" SET "billing_provider" = 'razorpay' WHERE "billing_subscription_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" DROP CONSTRAINT "workspaces_razorpay_subscription_id_unique";--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_billing_uq" UNIQUE("billing_provider","billing_subscription_id");--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_billing_ck" CHECK (("workspaces"."billing_provider" is null) = ("workspaces"."billing_subscription_id" is null));
