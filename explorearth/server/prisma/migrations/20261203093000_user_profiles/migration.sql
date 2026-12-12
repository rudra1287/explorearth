CREATE TABLE "UserProfile" (
    "userId" VARCHAR(30) NOT NULL,
    "bio" VARCHAR(160) NOT NULL DEFAULT '',
    "avatarContentType" VARCHAR(32),
    "avatarData" BYTEA,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserProfile_pkey" PRIMARY KEY ("userId")
);

INSERT INTO "UserProfile" ("userId", "updatedAt")
SELECT "id", CURRENT_TIMESTAMP FROM "User";

ALTER TABLE "UserProfile"
    ADD CONSTRAINT "UserProfile_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
