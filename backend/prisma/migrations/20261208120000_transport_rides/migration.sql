-- «Маячок» (Docs/transport-rides-roadmap.md, фаза 2а): поїздки пасажирів із GPS телефона (src/rides/store.ts)
-- AlterTable: точки пасажира лежать поруч із точками фіду трекерів, розрізняє їх source
ALTER TABLE "TransportVehiclePosition" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'feed',
ADD COLUMN "rideId" INTEGER,
ADD COLUMN "accuracy" DOUBLE PRECISION;

-- CreateTable
CREATE TABLE "TransportRide" (
    "cityCode" TEXT NOT NULL DEFAULT 'Malyn',
    "id" SERIAL NOT NULL,
    "clientId" TEXT NOT NULL,
    "clientRideId" TEXT NOT NULL,
    "personId" INTEGER,
    "secret" TEXT NOT NULL,
    "routeId" TEXT NOT NULL,
    "routeNo" TEXT NOT NULL,
    "pickedTripId" TEXT,
    "boardStopId" TEXT,
    "datasetRevision" TEXT,
    "plan" JSONB NOT NULL,
    "consentVersion" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "phase" TEXT NOT NULL DEFAULT 'waiting',
    "endReason" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "lastBatchAt" TIMESTAMP(3),
    "endRequestedAt" TIMESTAMP(3),
    "finalizingAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "rawPurgedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "fixCount" INTEGER NOT NULL DEFAULT 0,
    "stopsCounted" INTEGER NOT NULL DEFAULT 0,
    "summary" JSONB,
    "track" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TransportRide_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransportRideFix" (
    "cityCode" TEXT NOT NULL DEFAULT 'Malyn',
    "id" BIGSERIAL NOT NULL,
    "rideId" INTEGER NOT NULL,
    "deviceAt" TIMESTAMP(3) NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "accuracy" DOUBLE PRECISION,
    "sentAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransportRideFix_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TransportVehiclePosition_rideId_idx" ON "TransportVehiclePosition"("rideId");

-- CreateIndex
CREATE UNIQUE INDEX "TransportRide_cityCode_clientId_clientRideId_key" ON "TransportRide"("cityCode", "clientId", "clientRideId");

-- CreateIndex
CREATE INDEX "TransportRide_cityCode_status_startedAt_idx" ON "TransportRide"("cityCode", "status", "startedAt");

-- CreateIndex
CREATE INDEX "TransportRide_cityCode_startedAt_idx" ON "TransportRide"("cityCode", "startedAt");

-- CreateIndex
CREATE INDEX "TransportRide_personId_idx" ON "TransportRide"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "TransportRideFix_rideId_deviceAt_key" ON "TransportRideFix"("rideId", "deviceAt");

-- CreateIndex
CREATE INDEX "TransportRideFix_cityCode_rideId_idx" ON "TransportRideFix"("cityCode", "rideId");

-- CreateIndex
CREATE INDEX "TransportRideFix_cityCode_receivedAt_idx" ON "TransportRideFix"("cityCode", "receivedAt");
