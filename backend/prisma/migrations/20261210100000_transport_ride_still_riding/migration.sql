-- «Маячок»: «Схоже, ви вийшли» — мить, коли людина відповіла «Ні, я ще їду»; вихід, підтверджений не пізніше,
-- розбір треку не бере (src/rides/track.ts `stillRidingAt`). Давні поїздки лишаються без неї.
-- AlterTable
ALTER TABLE "TransportRide" ADD COLUMN "stillRidingAt" TIMESTAMP(3);
