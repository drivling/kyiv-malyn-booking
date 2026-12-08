-- «Маячок», фаза 4 (Docs/transport-rides-roadmap.md; src/rides/rewards.ts): бали за поїздки й виплати за них.
-- Денний ліміт зарахованих поїздок тримає унікальний ключ (місто, людина, доба, слот); NULL у слоті — бали не нараховано.

-- CreateTable
CREATE TABLE "TransportRideReward" (
    "cityCode" TEXT NOT NULL DEFAULT 'Malyn',
    "id" SERIAL NOT NULL,
    "rideId" INTEGER NOT NULL,
    "personId" INTEGER NOT NULL,
    "day" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "slot" INTEGER,
    "status" TEXT NOT NULL,
    "points" INTEGER NOT NULL DEFAULT 0,
    "stops" INTEGER NOT NULL,
    "tripKey" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TransportRideReward_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransportRidePayout" (
    "cityCode" TEXT NOT NULL DEFAULT 'Malyn',
    "id" SERIAL NOT NULL,
    "personId" INTEGER NOT NULL,
    "seq" INTEGER NOT NULL,
    "points" INTEGER NOT NULL,
    "uah" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'due',
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" TIMESTAMP(3),

    CONSTRAINT "TransportRidePayout_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TransportRideReward_cityCode_personId_idx" ON "TransportRideReward"("cityCode", "personId");

-- CreateIndex
CREATE INDEX "TransportRideReward_cityCode_month_status_idx" ON "TransportRideReward"("cityCode", "month", "status");

-- CreateIndex
CREATE INDEX "TransportRideReward_cityCode_tripKey_idx" ON "TransportRideReward"("cityCode", "tripKey");

-- CreateIndex
CREATE UNIQUE INDEX "TransportRideReward_cityCode_rideId_key" ON "TransportRideReward"("cityCode", "rideId");

-- CreateIndex
CREATE UNIQUE INDEX "TransportRideReward_cityCode_personId_day_slot_key" ON "TransportRideReward"("cityCode", "personId", "day", "slot");

-- CreateIndex
CREATE INDEX "TransportRidePayout_cityCode_status_idx" ON "TransportRidePayout"("cityCode", "status");

-- CreateIndex
CREATE UNIQUE INDEX "TransportRidePayout_cityCode_personId_seq_key" ON "TransportRidePayout"("cityCode", "personId", "seq");

