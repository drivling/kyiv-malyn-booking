-- Єдина база людей (Docs/people.md)
-- CreateTable
CREATE TABLE "PeopleVisitor" (
    "id" SERIAL NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "firstSeenAt" TIMESTAMP(3) NOT NULL,
    "firstSource" TEXT NOT NULL,
    "firstKind" TEXT NOT NULL,
    "firstPlaceType" TEXT,
    "firstPlaceId" TEXT,
    "firstPlaceName" TEXT,
    "firstCity" TEXT,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "events" INTEGER NOT NULL DEFAULT 0,
    "activeDays" INTEGER NOT NULL DEFAULT 0,
    "sources" TEXT[],
    "kinds" TEXT[],
    "cities" TEXT[],
    "personId" INTEGER,

    CONSTRAINT "PeopleVisitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PeopleIdentity" (
    "id" SERIAL NOT NULL,
    "visitorId" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "linkedVia" TEXT NOT NULL DEFAULT 'first',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PeopleIdentity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PeopleEvent" (
    "id" SERIAL NOT NULL,
    "visitorId" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "cityCode" TEXT,
    "placeType" TEXT,
    "placeId" TEXT,
    "placeName" TEXT,
    "detail" JSONB,
    "externalEventId" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PeopleEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PeopleSyncCursor" (
    "name" TEXT NOT NULL,
    "lastId" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PeopleSyncCursor_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE INDEX "PeopleVisitor_firstSeenAt_idx" ON "PeopleVisitor"("firstSeenAt");

-- CreateIndex
CREATE INDEX "PeopleVisitor_lastSeenAt_idx" ON "PeopleVisitor"("lastSeenAt");

-- CreateIndex
CREATE INDEX "PeopleVisitor_personId_idx" ON "PeopleVisitor"("personId");

-- CreateIndex
CREATE INDEX "PeopleIdentity_visitorId_idx" ON "PeopleIdentity"("visitorId");

-- CreateIndex
CREATE UNIQUE INDEX "PeopleIdentity_source_externalId_key" ON "PeopleIdentity"("source", "externalId");

-- CreateIndex
CREATE INDEX "PeopleEvent_visitorId_occurredAt_idx" ON "PeopleEvent"("visitorId", "occurredAt");

-- CreateIndex
CREATE INDEX "PeopleEvent_kind_occurredAt_idx" ON "PeopleEvent"("kind", "occurredAt");

-- CreateIndex
CREATE INDEX "PeopleEvent_placeId_visitorId_idx" ON "PeopleEvent"("placeId", "visitorId");

-- CreateIndex
CREATE INDEX "PeopleEvent_occurredAt_idx" ON "PeopleEvent"("occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "PeopleEvent_source_externalEventId_key" ON "PeopleEvent"("source", "externalEventId");

-- AddForeignKey
ALTER TABLE "PeopleVisitor" ADD CONSTRAINT "PeopleVisitor_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PeopleIdentity" ADD CONSTRAINT "PeopleIdentity_visitorId_fkey" FOREIGN KEY ("visitorId") REFERENCES "PeopleVisitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PeopleEvent" ADD CONSTRAINT "PeopleEvent_visitorId_fkey" FOREIGN KEY ("visitorId") REFERENCES "PeopleVisitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
