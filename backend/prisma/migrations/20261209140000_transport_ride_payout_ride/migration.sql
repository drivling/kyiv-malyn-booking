-- «Маячок», фаза 4б: поїздка, чиє нарахування дотягло людину до порогу виплати — за нею підсумок поїздки обіцяє
-- поповнення (rides/rewards.ts `payoutOf`). Давні виплати лишаються без неї.
-- AlterTable
ALTER TABLE "TransportRidePayout" ADD COLUMN "rideId" INTEGER;
