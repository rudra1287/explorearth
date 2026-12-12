CREATE TYPE "FriendshipStatus" AS ENUM ('PENDING', 'ACCEPTED');

CREATE TABLE "Friendship" (
    "id" VARCHAR(30) NOT NULL,
    "leftUserId" VARCHAR(30) NOT NULL,
    "rightUserId" VARCHAR(30) NOT NULL,
    "requestedById" VARCHAR(30) NOT NULL,
    "status" "FriendshipStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Friendship_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Friendship_leftUserId_rightUserId_key"
    ON "Friendship"("leftUserId", "rightUserId");
CREATE INDEX "Friendship_leftUserId_status_idx"
    ON "Friendship"("leftUserId", "status");
CREATE INDEX "Friendship_rightUserId_status_idx"
    ON "Friendship"("rightUserId", "status");
CREATE INDEX "Friendship_requestedById_status_idx"
    ON "Friendship"("requestedById", "status");

ALTER TABLE "Friendship"
    ADD CONSTRAINT "Friendship_leftUserId_fkey"
    FOREIGN KEY ("leftUserId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Friendship"
    ADD CONSTRAINT "Friendship_rightUserId_fkey"
    FOREIGN KEY ("rightUserId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Friendship"
    ADD CONSTRAINT "Friendship_requestedById_fkey"
    FOREIGN KEY ("requestedById") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "Friendship" (
    "id", "leftUserId", "rightUserId", "requestedById", "status", "createdAt", "updatedAt"
)
SELECT
    substring(md5(members."conversationId"), 1, 30),
    members."leftUserId",
    members."rightUserId",
    members."leftUserId",
    'ACCEPTED',
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM (
    SELECT
        "conversationId",
        min("userId" COLLATE "C") AS "leftUserId",
        max("userId" COLLATE "C") AS "rightUserId",
        count(*) AS "memberCount"
    FROM "ConversationMember"
    GROUP BY "conversationId"
) AS members
WHERE members."memberCount" = 2;
