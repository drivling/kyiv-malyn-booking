-- Подарунок пасажирові № 1000 з наклейок (passenger-gift.ts)
-- CreateTable
CREATE TABLE "PassengerGift" (
    "cityCode" TEXT NOT NULL DEFAULT 'Malyn',
    "number" INTEGER NOT NULL,
    "clientId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "visits" INTEGER NOT NULL DEFAULT 1,
    "lastVisitAt" TIMESTAMP(3) NOT NULL,
    "offers" INTEGER NOT NULL DEFAULT 0,
    "lastOfferVisit" INTEGER,
    "lastOfferAt" TIMESTAMP(3),
    "declines" INTEGER NOT NULL DEFAULT 0,
    "declinedAt" TIMESTAMP(3),
    "phone" TEXT,
    "phoneAt" TIMESTAMP(3),
    "wantsMeeting" BOOLEAN,

    CONSTRAINT "PassengerGift_pkey" PRIMARY KEY ("cityCode","number")
);

-- CreateIndex
CREATE UNIQUE INDEX "PassengerGift_cityCode_clientId_key" ON "PassengerGift"("cityCode", "clientId");
