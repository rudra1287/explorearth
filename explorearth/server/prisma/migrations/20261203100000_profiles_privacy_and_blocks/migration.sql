CREATE TYPE "ProfileVisibility" AS ENUM ('FRIENDS', 'PUBLIC');

ALTER TABLE "UserProfile"
    ADD COLUMN "coverContentType" VARCHAR(32),
    ADD COLUMN "coverData" BYTEA,
    ADD COLUMN "visibility" "ProfileVisibility" NOT NULL DEFAULT 'FRIENDS',
    ADD COLUMN "showOnline" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "showLastSeen" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "readReceipts" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "notifications" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "BlockedUser" (
    "blockerId" VARCHAR(30) NOT NULL,
    "blockedId" VARCHAR(30) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BlockedUser_pkey" PRIMARY KEY ("blockerId", "blockedId")
);

CREATE INDEX "BlockedUser_blockedId_idx" ON "BlockedUser"("blockedId");

ALTER TABLE "BlockedUser"
    ADD CONSTRAINT "BlockedUser_blockerId_fkey"
    FOREIGN KEY ("blockerId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BlockedUser"
    ADD CONSTRAINT "BlockedUser_blockedId_fkey"
    FOREIGN KEY ("blockedId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
