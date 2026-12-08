-- «Факт прибуття» на живому табло (Docs/transport-rides-roadmap.md, «Живий шар»): чи позначка про той самий рейс
-- (trip — у вікні привʼязки «Маячка», зсуває час рейсу на табло) чи, найпевніше, про інший автобус (other_bus).
-- NULL — старі позначки, на табло не показуються.

-- AlterTable
ALTER TABLE "TransportArrivalReport" ADD COLUMN "liveStatus" TEXT;

-- Мить події з телефона (позначка з офлайн-черги приходить пізніше): свіжість на табло рахується від неї.
-- NULL — старі позначки.
ALTER TABLE "TransportArrivalReport" ADD COLUMN "occurredAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "TransportArrivalReport_cityCode_serviceDate_idx" ON "TransportArrivalReport"("cityCode", "serviceDate");
