import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { SiteContactBlock } from '@/components/SiteContactBlock/SiteContactBlock';
import {
  COMPANY_LEGAL_PATH,
  COMPANY_EDR_INFO_URL,
  companyEdrRecord,
  COMPANY_LEGAL_ADDRESS_UA,
  COMPANY_LEGAL_ADDRESS_SHORT_UA,
  COMPANY_CITY_UA,
  COMPANY_EXECUTIVE_OFFICIAL_TITLE,
  COMPANY_FOOTER_PREFIX,
  COMPANY_FOOTER_SUFFIX,
} from '@/legal/companyLegal';
import {
  currentSiteDomain,
  PRIVACY_SECTION_ID,
  REFERRAL_PROMO_SECTION_ID,
  RIDES_RULES_SECTION_ID,
  siteDomainsLabel,
  TELEGRAM_BOT_URL,
  TELEGRAM_BOT_USERNAME,
  TERMS_SECTION_ID,
} from '@/legal/sitePublic';
import { primaryUrl, SITE_DOMAINS } from '@/site/siteConfig';
import { OPEN_DATA_LICENSE, OWN_NET_CASE_URL } from '@/pages/LocalTransportPage/openData';
import { BuildStamp } from '@/pwa/BuildStamp';
import { DEFAULT_RIDE_RULES } from '@/pages/LocalTransportPage/ride/rideText';
import { usePageSeo } from '@/hooks/usePageSeo';
import './privacyPolicyContent.css';
import './CompanyLegalPage.css';

export const CompanyLegalPage: React.FC = () => {
  const location = useLocation();
  const [isFullAddressVisible, setIsFullAddressVisible] = useState(false);
  const [isReferralTermsOpen, setIsReferralTermsOpen] = useState(
    () => typeof window !== 'undefined' && window.location.hash === `#${REFERRAL_PROMO_SECTION_ID}`
  );
  const [isRidesRulesOpen, setIsRidesRulesOpen] = useState(
    () => typeof window !== 'undefined' && window.location.hash === `#${RIDES_RULES_SECTION_ID}`
  );

  // Сторінка спільна для всіх доменів сервісу: назва домену — поточна,
  // канонікал — на головному домені (контент однаковий).
  const siteDomain = currentSiteDomain();
  const domainsLabel = siteDomainsLabel();
  const hasSeveralDomains = SITE_DOMAINS.length > 1;

  usePageSeo({
    title: `Про нас | ${siteDomain}`,
    canonicalUrl: primaryUrl(COMPANY_LEGAL_PATH),
    description: `Про сервіс ${siteDomain}: реквізити компанії, політика конфіденційності, умови користування та акція «Приведи друга».`,
  });

  useEffect(() => {
    const legalHashes = new Set([
      `#${PRIVACY_SECTION_ID}`,
      `#${TERMS_SECTION_ID}`,
      `#${REFERRAL_PROMO_SECTION_ID}`,
      `#${RIDES_RULES_SECTION_ID}`,
    ]);
    if (!legalHashes.has(location.hash)) return;
    if (location.hash === `#${REFERRAL_PROMO_SECTION_ID}`) {
      setIsReferralTermsOpen(true);
    }
    if (location.hash === `#${RIDES_RULES_SECTION_ID}`) {
      setIsRidesRulesOpen(true);
    }
    const id = window.requestAnimationFrame(() => {
      const targetId = location.hash.replace('#', '');
      document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    return () => window.cancelAnimationFrame(id);
  }, [location.hash, location.pathname]);

  const c = companyEdrRecord;
  const rideRules = DEFAULT_RIDE_RULES;

  return (
    <div className="company-legal-page">
      <div className="company-legal-card company-legal-card--wide">
        <h1 className="company-legal-title">Про нас</h1>

        <nav className="company-legal-toc" aria-label="Розділи сторінки">
          <a href={`#${REFERRAL_PROMO_SECTION_ID}`} className="company-legal-toc-link">
            Акція «Приведи друга»
          </a>
          <span className="company-legal-toc-sep" aria-hidden="true">
            ·
          </span>
          <a href={`#${RIDES_RULES_SECTION_ID}`} className="company-legal-toc-link">
            «Маячок»
          </a>
          <span className="company-legal-toc-sep" aria-hidden="true">
            ·
          </span>
          <a href={`#${PRIVACY_SECTION_ID}`} className="company-legal-toc-link">
            Політика конфіденційності
          </a>
          <span className="company-legal-toc-sep" aria-hidden="true">
            ·
          </span>
          <a href={`#${TERMS_SECTION_ID}`} className="company-legal-toc-link">
            Умови користування
          </a>
        </nav>

        {/* Принцип «спочатку офлайн» (Docs/transport-pwa-2026-10.md «Що покрито / що ні»,
            Docs/manifesto-communication-2026-10.md): межі чесно — лише розділ транспорту; дані — відносним шляхом,
            кейс і ліцензія — зовнішні адреси own-net.com */}
        <p className="company-legal-highlight__hint">
          Розділ <a href="/transport">«Транспорт Малина»</a> працює без мережі: табло зупинок, розклади маршрутів, схема
          і планер відкриваються без інтернету й без нашого сервера після першого відвідування, а сам розділ можна
          встановити на телефон як застосунок «Як доїхати». Карта, міжміське табло, бронювання й найперше відкриття
          потребують з'єднання. Розклад можна забрати з собою (<a href="/transport/scheme#open-data">GTFS і JSON</a>),
          а все, що ми знаємо про вас, — одним файлом або видалити на <a href="/user">сторінці профілю</a> чи в боті
          (/mydata, /deleteme): код і дані відкриті за{' '}
          <a href={OPEN_DATA_LICENSE.url} rel="license noopener" target="_blank">
            {OPEN_DATA_LICENSE.name}
          </a>
          , а що саме зроблено за маніфестом own-net і що ще ні — у{' '}
          <a href={OWN_NET_CASE_URL} rel="noopener" target="_blank">
            кейсі на own-net.com
          </a>
          .
        </p>
        {/* П7 «перевірювана архітектура» (Docs/transport-verifiable-build-2026-10.md): збірка, воркер, дані — і як звірити */}
        <BuildStamp />

        <div className="company-legal-highlight" aria-labelledby="company-legal-block-title">
          <div className="company-legal-highlight__head">
            <h2 id="company-legal-block-title" className="company-legal-highlight__title">
              Юридична інформація
            </h2>
            <a
              href={COMPANY_EDR_INFO_URL}
              className="company-legal-external company-legal-external--pill"
              target="_blank"
              rel="noopener noreferrer"
            >
              Перевірити реквізити в ЄДР
            </a>
          </div>
          <p className="company-legal-highlight__hint">
            Офіційні реєстраційні дані компанії у державному реєстрі.
          </p>
          <dl className="company-legal-dl company-legal-dl--tight">
            <div>
              <dt>Повна назва</dt>
              <dd>{c.fullNameUa}</dd>
            </div>
            <div>
              <dt>Скорочена назва</dt>
              <dd>{c.shortNameUa}</dd>
            </div>
            <div>
              <dt>Повна назва англійською</dt>
              <dd>{c.fullNameEn}</dd>
            </div>
            <div>
              <dt>Код ЄДРПОУ</dt>
              <dd>{c.edrpou}</dd>
            </div>
            <div>
              <dt>Юридична адреса</dt>
              <dd>
                <div className="company-legal-address-surface">
                  <div className="company-legal-address-row">
                    <div className="company-legal-address-copy">
                      <p className="company-legal-address-short">{COMPANY_LEGAL_ADDRESS_SHORT_UA}</p>
                    </div>
                    <button
                      type="button"
                      className="company-legal-address-toggle"
                      aria-expanded={isFullAddressVisible}
                      aria-controls="company-legal-full-address"
                      onClick={() => setIsFullAddressVisible((prev) => !prev)}
                    >
                      <span>{isFullAddressVisible ? 'Сховати' : 'Показати повну адресу'}</span>
                      <span
                        aria-hidden="true"
                        className={`company-legal-address-toggle-icon ${isFullAddressVisible ? 'is-open' : ''}`}
                      >
                        ▾
                      </span>
                    </button>
                  </div>
                  <p
                    id="company-legal-full-address"
                    className={`company-legal-address-full ${isFullAddressVisible ? 'is-visible' : ''}`}
                    aria-hidden={!isFullAddressVisible}
                  >
                    {COMPANY_LEGAL_ADDRESS_UA}
                  </p>
                </div>
              </dd>
            </div>
            <div>
              <dt>Місто реєстрації</dt>
              <dd>{COMPANY_CITY_UA}</dd>
            </div>
          </dl>
        </div>

        <section className="company-legal-section" aria-labelledby="gov-heading">
          <h2 id="gov-heading" className="company-legal-h2">
            Керівництво
          </h2>
          <dl className="company-legal-dl">
            <div>
              <dt>{COMPANY_EXECUTIVE_OFFICIAL_TITLE}</dt>
              <dd>{c.generalDirectorName}</dd>
            </div>
            <div>
              <dt>Засновник</dt>
              <dd>{c.founderName}</dd>
            </div>
          </dl>
        </section>

        <SiteContactBlock
          className="company-legal-contact-wrap"
          headingId="contact-block-heading"
          title="Контакти"
        />

        <section
          id={REFERRAL_PROMO_SECTION_ID}
          className="company-legal-section company-legal-referral"
          aria-labelledby="referral-promo-heading"
        >
          <div className="company-legal-referral-teaser">
            <h2 id="referral-promo-heading" className="company-legal-h2">
              Акція «Приведи друга»
            </h2>
            <p>
              Маркетингова акція сервісу попуток: запроси друга в бот, після підтвердженої поїздки (два фото)
              учасники можуть отримати бонус у вигляді <strong>поповнення мобільного рахунку</strong>.
            </p>
            <p className="company-legal-referral-summary">
              Орієнтири: до <strong>10 грн</strong> за нового друга після першої кваліфікації ·{' '}
              <strong>20 грн</strong> за підтверджену поїздку пасажира (до 3) · <strong>20 грн</strong> самому
              пасажиру за підтвердження · <strong>40 грн</strong>, якщо друг-водій запросив пасажира, і той
              підтвердив поїздку. Це не лотерея.
            </p>
            <button
              type="button"
              className="company-legal-address-toggle"
              aria-expanded={isReferralTermsOpen}
              aria-controls="referral-promo-full"
              onClick={() => setIsReferralTermsOpen((prev) => !prev)}
            >
              <span>{isReferralTermsOpen ? 'Сховати повні умови' : 'Показати повні умови акції'}</span>
              <span
                aria-hidden="true"
                className={`company-legal-address-toggle-icon ${isReferralTermsOpen ? 'is-open' : ''}`}
              >
                ▾
              </span>
            </button>
          </div>

          <div
            id="referral-promo-full"
            className={`company-legal-referral-full ${isReferralTermsOpen ? 'is-visible' : ''}`}
            aria-hidden={!isReferralTermsOpen}
          >
            <p className="privacy-policy-lead privacy-policy-lead--owner">
              Організатор: {COMPANY_FOOTER_PREFIX}
              <strong>
                {c.shortNameUa}, код ЄДРПОУ {c.edrpou}
              </strong>
              {COMPANY_FOOTER_SUFFIX} Сервіс: <strong>{domainsLabel}</strong>, Telegram-бот{' '}
              <a href={TELEGRAM_BOT_URL} className="privacy-policy-link">
                @{TELEGRAM_BOT_USERNAME}
              </a>
              .
            </p>

            <section className="privacy-policy-section" aria-labelledby="ref-nature">
              <h3 id="ref-nature">1. Характер акції</h3>
              <p>
                Акція має рекламний (маркетинговий) характер. Вона <strong>не є</strong> лотереєю, розіграшем,
                азартною грою чи публічною обіцянкою винагороди без обмежень. Участь означає згоду з цими умовами
                та з{' '}
                <a href={`#${TERMS_SECTION_ID}`} className="privacy-policy-link">
                  умовами користування
                </a>{' '}
                сервісу.
              </p>
            </section>

            <section className="privacy-policy-section" aria-labelledby="ref-who">
              <h3 id="ref-who">2. Учасники</h3>
              <ul className="privacy-policy-list">
                <li>
                  <strong>Запрошувач</strong> — зареєстрований користувач бота, який запрошує друга.
                </li>
                <li>
                  <strong>Друг</strong> — особа, запрошена персональним посиланням, номером телефону або Telegram
                  @username, яка зареєструвалась у боті.
                </li>
                <li>Один друг може мати лише одного запрошувача.</li>
                <li>Участь з 18 років або за згодою законного представника.</li>
              </ul>
            </section>

            <section className="privacy-policy-section" aria-labelledby="ref-how">
              <h3 id="ref-how">3. Як взяти участь</h3>
              <p>
                У боті: кнопка «Приведи друга» або команда /invite. Надішліть другу посилання або вкажіть його
                номер / @username. Друг додає попутку (водій або пасажир) через бот або сайт{' '}
                <Link to="/mizhgorodski" className="privacy-policy-link">
                  {siteDomain}/mizhgorodski
                </Link>
                .
              </p>
              <p>
                <strong>Сама реєстрація друга грошей не дає.</strong> Бонус з’являється лише після кваліфікації за
                правилами нижче та перевірки організатором.
              </p>
            </section>

            <section className="privacy-policy-section" aria-labelledby="ref-rewards">
              <h3 id="ref-rewards">4. Розміри бонусів</h3>
              <ul className="privacy-policy-list">
                <li>
                  <strong>10 грн</strong> запрошувачу — за нового друга (якого ще не було в базі клієнтів) після
                  його першої кваліфікації (один раз).
                </li>
                <li>
                  <strong>20 грн</strong> запрошувачу — за кожну підтверджену поїздку друга-пасажира (до 3 поїздок).
                </li>
                <li>
                  <strong>20 грн</strong> самому запрошеному пасажиру — за власне підтвердження поїздки фото (до 3).
                </li>
                <li>
                  <strong>40 грн</strong> запрошувачу водія — якщо друг розмістив поїздку як водій, запросив
                  пасажира, і цей пасажир підтвердив поїздку двома фото (один раз). Саме розміщення оголошення
                  водія бонусу не дає.
                </li>
              </ul>
              <p>
                Якщо контакт уже був у базі клієнтів, але ще не підключав бота — запрошення можливе, проте бонус
                10 грн за «нового» не нараховується; бонуси за підтверджені поїздки — за загальними правилами. Якщо
                бот уже підключений — запрошення для акції не зараховується.
              </p>
            </section>

            <section className="privacy-policy-section" aria-labelledby="ref-photos">
              <h3 id="ref-photos">5. Підтвердження поїздки</h3>
              <p>
                Пасажир підтверджує поїздку командою /confirmride (або відповідною кнопкою): фото на місці
                відправлення та фото після прибуття. Надсилаючи фото, учасник надає згоду на їх використання в
                рекламних матеріалах сервісу без публікації телефонів та інших зайвих персональних даних.
              </p>
            </section>

            <section className="privacy-policy-section" aria-labelledby="ref-payout">
              <h3 id="ref-payout">6. Виплата — поповнення мобільного</h3>
              <ul className="privacy-policy-list">
                <li>
                  Спосіб виплати: <strong>поповнення мобільного рахунку (передплати)</strong> на номер телефону,
                  зареєстрований учасником у боті / профілі.
                </li>
                <li>
                  Спочатку нарахування в статусі очікування; виплата — після схвалення організатором, як правило
                  протягом 14 робочих днів.
                </li>
                <li>
                  Учасник відповідає за актуальність номера. При помилці номера, блокуванні оператором або
                  неможливості поповнення організатор може запропонувати повторну спробу чи інший узгоджений
                  спосіб.
                </li>
                <li>
                  Організатор може запросити мінімальне підтвердження володіння номером перед поповненням.
                </li>
                <li>
                  Бонус має маркетинговий характер у формі поповнення рахунку. Податкові наслідки (якщо виникають)
                  визначаються законодавством України.
                </li>
              </ul>
            </section>

            <section className="privacy-policy-section" aria-labelledby="ref-limits">
              <h3 id="ref-limits">7. Обмеження та модерація</h3>
              <ul className="privacy-policy-list">
                <li>Не можна запросити самого себе.</li>
                <li>Один запрошувач на одного друга; ліміт 3 підтверджених пасажирських поїздок на друга.</li>
                <li>
                  Організатор може відхилити або скасувати нарахування при ознаках зловживання, технічних помилках
                  чи порушенні умов сервісу.
                </li>
                <li>
                  Організатор може змінити або зупинити акцію; уже схвалені суми виконуються за цими правилами.
                </li>
              </ul>
            </section>

            <section className="privacy-policy-section" aria-labelledby="ref-privacy">
              <h3 id="ref-privacy">8. Персональні дані</h3>
              <p>
                Номер телефону, дані про запрошення та підтвердження поїздок обробляються для проведення акції та
                виплати згідно з{' '}
                <a href={`#${PRIVACY_SECTION_ID}`} className="privacy-policy-link">
                  політикою конфіденційності
                </a>
                .
              </p>
              <p>
                Питання щодо акції: {' '}
                <a href={`mailto:${c.email}`} className="privacy-policy-link">
                  {c.email}
                </a>
                .
              </p>
            </section>
          </div>
        </section>

        <section
          id={RIDES_RULES_SECTION_ID}
          className="company-legal-section company-legal-referral"
          aria-labelledby="rides-rules-heading"
        >
          {/* «Маячок» (Docs/transport-rides-roadmap.md, фаза 4б). Числа — типові правила (ride/rideText.ts
              DEFAULT_RIDE_RULES = backend rides/config.ts DEFAULT_REWARD); що діє саме зараз, показує екран згоди.
              Текст — чернетка для юристів (рішення власника 2026-12-08: від 14 років самостійно). */}
          <div className="company-legal-referral-teaser">
            <h2 id="rides-rules-heading" className="company-legal-h2">
              «Маячок»: поїздки з GPS і бали
            </h2>
            <p>
              Пасажир міського транспорту може добровільно ділитися місцем свого телефона під час поїздки: так ми
              уточнюємо час автобуса для інших пасажирів і перевіряємо розклад. За поїздки нараховуються бали, а за
              набрані бали — <strong>поповнення мобільного рахунку</strong>.
            </p>
            <p className="company-legal-referral-summary">
              Зараз: від <strong>{rideRules.tiers[0]?.minStops} зупинок</strong> — {rideRules.tiers[0]?.points} бал
              {rideRules.tiers[1] ? (
                <>
                  , від <strong>{rideRules.tiers[1].minStops}</strong> — {rideRules.tiers[1].points}
                </>
              ) : null}{' '}
              · до <strong>{rideRules.dailyLimit} поїздок</strong> на добу · <strong>{rideRules.payoutPoints} балів</strong> —
              поповнення на <strong>{rideRules.payoutUah} грн</strong>. Участь — з 14 років. Це не лотерея.
            </p>
            <button
              type="button"
              className="company-legal-address-toggle"
              aria-expanded={isRidesRulesOpen}
              aria-controls="rides-rules-full"
              onClick={() => setIsRidesRulesOpen((prev) => !prev)}
            >
              <span>{isRidesRulesOpen ? 'Сховати правила' : 'Показати правила «Маячка»'}</span>
              <span aria-hidden="true" className={`company-legal-address-toggle-icon ${isRidesRulesOpen ? 'is-open' : ''}`}>
                ▾
              </span>
            </button>
          </div>

          <div
            id="rides-rules-full"
            className={`company-legal-referral-full ${isRidesRulesOpen ? 'is-visible' : ''}`}
            aria-hidden={!isRidesRulesOpen}
          >
            <p className="privacy-policy-lead privacy-policy-lead--owner">
              Організатор: {COMPANY_FOOTER_PREFIX}
              <strong>
                {c.shortNameUa}, код ЄДРПОУ {c.edrpou}
              </strong>
              {COMPANY_FOOTER_SUFFIX} Сервіс: <strong>{domainsLabel}</strong>, розділ «Транспорт».
            </p>

            <section className="privacy-policy-section" aria-labelledby="rides-nature">
              <h3 id="rides-nature">1. Що це</h3>
              <p>
                «Маячок» — рекламна (маркетингова) програма сервісу. Вона <strong>не є</strong> лотереєю, розіграшем,
                азартною грою, роботою чи наданням послуг організатору. Участь добровільна; її можна припинити будь-якої
                миті. Участь означає згоду з цими правилами та з{' '}
                <a href={`#${TERMS_SECTION_ID}`} className="privacy-policy-link">
                  умовами користування
                </a>{' '}
                сервісу.
              </p>
            </section>

            <section className="privacy-policy-section" aria-labelledby="rides-who">
              <h3 id="rides-who">2. Хто може брати участь</h3>
              <ul className="privacy-policy-list">
                <li>
                  Особа, якій <strong>виповнилося 14 років</strong>: вона підтверджує це галочкою «Мені вже є 14 років»
                  на екрані згоди перед поїздкою. Згода законного представника для участі не потрібна.
                </li>
                <li>
                  Учасник лишив на сайті свій номер телефону (форма на табло зупинки або бронювання). Бали
                  нараховуються на цей номер; один номер — один учасник.
                </li>
                <li>Поки програма тестується, брати участь можуть лише номери, які визначив організатор.</li>
              </ul>
            </section>

            <section className="privacy-policy-section" aria-labelledby="rides-how">
              <h3 id="rides-how">3. Як проходить поїздка</h3>
              <p>
                На табло зупинки учасник натискає «Я їду цим» на картці рейсу (або обирає маршрут у рядку «Сідаєте в
                інший автобус?»), читає екран згоди й натискає «Почати». Браузер просить дозволу на геолокацію. Поки
                поїздка триває, сторінка має бути відкритою, а екран — увімкненим. Поїздка закінчується сама, коли
                учасник вийшов з автобуса, або кнопкою «Завершити поїздку».
              </p>
            </section>

            <section className="privacy-policy-section" aria-labelledby="rides-points">
              <h3 id="rides-points">4. Бали</h3>
              <ul className="privacy-policy-list">
                <li>
                  Зупинка зараховується, коли телефон проїхав її разом з автобусом лінією маршруту. За поїздку від{' '}
                  {rideRules.tiers[0]?.minStops} зупинок — {rideRules.tiers[0]?.points} бал
                  {rideRules.tiers[1] ? `, від ${rideRules.tiers[1].minStops} — ${rideRules.tiers[1].points}` : ''}.
                </li>
                <li>Бали дають не більше ніж {rideRules.dailyLimit} поїздки за добу (за київським часом).</li>
                <li>
                  Кількість оплачуваних поїздок одним рейсом і загальна кількість балів на місяць обмежені бюджетом
                  програми; поїздка понад ці межі зараховується без балів.
                </li>
                <li>
                  Актуальні числа показує екран згоди перед кожною поїздкою. Організатор може їх змінити; уже нараховані
                  бали від цього не зменшуються.
                </li>
              </ul>
            </section>

            <section className="privacy-policy-section" aria-labelledby="rides-payout">
              <h3 id="rides-payout">5. Виплата — поповнення мобільного</h3>
              <ul className="privacy-policy-list">
                <li>
                  Набрані <strong>{rideRules.payoutPoints} балів</strong> обмінюються на{' '}
                  <strong>поповнення мобільного рахунку на {rideRules.payoutUah} грн</strong> на номер учасника.
                </li>
                <li>Поповнення — після перевірки організатором, як правило протягом 14 робочих днів.</li>
                <li>
                  Учасник відповідає за актуальність номера. Якщо поповнити номер неможливо, організатор може
                  запропонувати повторну спробу чи інший узгоджений спосіб.
                </li>
                <li>
                  Бонус має маркетинговий характер у формі поповнення рахунку. Податкові наслідки (якщо виникають)
                  визначаються законодавством України.
                </li>
              </ul>
            </section>

            <section className="privacy-policy-section" aria-labelledby="rides-limits">
              <h3 id="rides-limits">6. Обмеження та модерація</h3>
              <ul className="privacy-policy-list">
                <li>
                  За місцем телефона не завжди можна відрізнити автобус від машини, що їде тим самим шляхом, чи
                  підміну місця. Тому організатор може анулювати бали за поїздку або відключити номер від програми при
                  ознаках зловживання чи технічній помилці.
                </li>
                <li>Організатор може змінити або зупинити програму; уже схвалені поповнення виконуються.</li>
              </ul>
            </section>

            <section className="privacy-policy-section" aria-labelledby="rides-privacy">
              <h3 id="rides-privacy">7. Персональні дані</h3>
              <ul className="privacy-policy-list">
                <li>
                  Під час поїздки ми отримуємо місце телефона (GPS) — від «Почати» до кінця поїздки, і більше нічого.
                  Сирі точки видаляються, щойно поїздка закінчилась; зберігаються лише шлях автобусом від посадки до
                  виходу (без дороги до зупинки й від неї), підсумок поїздки (маршрут, зупинки, час) і бали.
                </li>
                <li>
                  З поїздок ми рахуємо, де й коли проїхав автобус, щоб уточнювати розклад; ці дані повʼязані з
                  автобусом, а не з людиною, і зберігаються до 30 днів.
                </li>
                <li>
                  Про поїздку від {rideRules.tiers[0]?.minStops} зупинок ми повідомляємо рекламному кабінету Meta
                  лише сам факт поїздки з хешем номера телефону — без маршруту, зупинок, часу й місця.
                </li>
                <li>
                  Поїздки входять у файл «Завантажити мої дані». Коли ви видаляєте акаунт (див.{' '}
                  <a href={`#${PRIVACY_SECTION_ID}`} className="privacy-policy-link">
                    політику конфіденційності
                  </a>
                  ), поїздки відвʼязуються від вас і лишаються знеособленими — для статистики розкладу, а нараховані
                  бали — в обліку.
                </li>
              </ul>
              <p>
                Питання щодо «Маячка»:{' '}
                <a href={`mailto:${c.email}`} className="privacy-policy-link">
                  {c.email}
                </a>
                .
              </p>
            </section>
          </div>
        </section>

        <div id={PRIVACY_SECTION_ID} className="company-legal-privacy">
          <h2 className="privacy-policy-title privacy-policy-title--section">Політика конфіденційності</h2>
          <p className="privacy-policy-lead privacy-policy-lead--owner">
            {COMPANY_FOOTER_PREFIX}
            <strong>
              {c.shortNameUa}, код ЄДРПОУ {c.edrpou}
            </strong>
            {COMPANY_FOOTER_SUFFIX}
          </p>
          <p className="privacy-policy-lead">
            Тут просто і прозоро пояснюємо, які дані збирає сайт <strong>{siteDomain}</strong>, на яких
            підставах ми їх обробляємо, як довго зберігаємо та які права має користувач.
            {hasSeveralDomains ? (
              <>
                {' '}
                Політика однакова для всіх доменів сервісу: <strong>{domainsLabel}</strong> — це один сервіс,
                спільна база даних і той самий Telegram-бот.
              </>
            ) : null}
          </p>

          <section className="privacy-policy-section" aria-labelledby="privacy-who">
            <h2 id="privacy-who">Хто ми</h2>
            <p>
              Оператор персональних даних — це саме товариство, реквізити якого наведено в розділі «Юридична
              інформація» вище на цій сторінці.
            </p>
          </section>

          <section className="privacy-policy-section" aria-labelledby="privacy-collect">
            <h2 id="privacy-collect">Які дані ми збираємо</h2>
            <ul className="privacy-policy-list">
              <li>
                <strong>Імʼя або нікнейм</strong> — якщо ви вказуєте ці дані у профілі чи формі.
              </li>
              <li>
                <strong>Телефон та email</strong> — для встановлення контакту між користувачами, сервісних
                повідомлень і (за участі в акціях) поповнення мобільного рахунку.
              </li>
              <li>
                <strong>Дані оголошень</strong> — маршрут, час, коментарі та інша інформація, яку ви публікуєте.
              </li>
              <li>
                <strong>Технічні дані і cookie</strong> — IP-адреса, тип пристрою/браузера, мова, дата і час відвідувань,
                технічні журнали, cookie-файли.
              </li>
              <li id="privacy-rides">
                <strong>Місце телефона під час поїздки з «Маячком»</strong> — лише якщо ви самі почали поїздку на табло
                зупинки і лише до її кінця; що саме зберігається і як довго — у{' '}
                <a href={`#${RIDES_RULES_SECTION_ID}`} className="privacy-policy-link">
                  правилах «Маячка»
                </a>
                .
              </li>
            </ul>
          </section>

          <section className="privacy-policy-section" aria-labelledby="privacy-why">
            <h2 id="privacy-why">Правові підстави і мета обробки</h2>
            <ul className="privacy-policy-list">
              <li>
                <strong>Згода</strong> — коли ви добровільно надаєте дані у формах, профілі або приймаєте cookie.
              </li>
              <li>
                <strong>Виконання договору</strong> — для надання доступу до функцій платформи та сервісної комунікації.
              </li>
              <li>
                <strong>Законний інтерес</strong> — для безпеки, захисту від шахрайства, стабільної роботи та аналітики.
              </li>
              <li>
                <strong>Мета</strong> — забезпечити роботу платформи, встановлення контакту між користувачами,
                модерацію контенту, підтримку, проведення маркетингових акцій (зокрема поповнення мобільного),
                покращення сервісу та виконання вимог законодавства України.
              </li>
            </ul>
          </section>

          <section className="privacy-policy-section" aria-labelledby="privacy-legal">
            <h2 id="privacy-legal">Передача даних і міжнародна передача</h2>
            <p>
              Ми не продаємо персональні дані. Дані можуть отримувати лише підрядники, які забезпечують роботу сайту:
              хостинг-провайдери та сервіси аналітики (зокрема Google Analytics).
            </p>
            <p>
              У звʼязку з використанням Google Analytics частина технічних даних може передаватися компанії Google LLC
              (США). Така передача здійснюється лише в обсязі, необхідному для аналітики та покращення сервісу.
            </p>
            <p>
              Про поїздку учасника «Маячка» рекламний кабінет Meta Platforms отримує лише сам факт поїздки з хешем
              номера телефону — без маршруту, часу й місця (
              <a href={`#${RIDES_RULES_SECTION_ID}`} className="privacy-policy-link">
                правила «Маячка»
              </a>
              , розділ 7).
            </p>
          </section>

          <section className="privacy-policy-section" aria-labelledby="privacy-cookies">
            <h2 id="privacy-cookies">Файли cookie та аналітика</h2>
            <p>
              Cookie потрібні для коректної роботи сайту, збереження базових налаштувань і веб-аналітики. Користуючись
              сайтом, ви погоджуєтеся на використання cookie.
            </p>
            <p>
              Для власної статистики сайт зберігає у браузері випадковий анонімний ідентифікатор: щоб рахувати
              людей, а не відкриття сторінок (наприклад, скільки людей прийшли з QR-наклейок на зупинках і
              повертаються на сайт), і відсіювати повтори. Він не повʼязаний з вашим імʼям, телефоном чи акаунтом.
            </p>
            <p>
              Якщо ви відкривали табло з QR-наклейки, браузер також памʼятає, з яких зупинок, і порядковий номер
              пасажира, а сайт зберігає те саме за цим анонімним ідентифікатором — щоб колись привітати постійних
              пасажирів. Стерти це на пристрої можна кнопкою «Очистити мої дані на цьому пристрої» в розділі
              «Налаштування на цьому пристрої» на сторінці схеми транспорту.
            </p>
            <p>
              Ви можете вимкнути або обмежити cookie у браузері. У такому разі частина функцій може працювати
              некоректно.
            </p>
          </section>

          <section className="privacy-policy-section" aria-labelledby="privacy-retention">
            <h2 id="privacy-retention">Строки зберігання</h2>
            <ul className="privacy-policy-list">
              <li>
                дані акаунта та оголошень — протягом користування сервісом. Коли ви видаляєте акаунт самі (сторінка
                профілю або команда /deleteme у боті), ім'я, телефон і Telegram стираються одразу, майбутні бронювання й
                оголошення знімаються, минулі поїздки лишаються без прив'язки до вас — для статистики; нарахування
                акції «Приведи друга» лишаються в обліку. Резервні копії бази хостинг-провайдера живуть до 30 днів;
              </li>
              <li>
                поїздки «Маячка»: сирі точки GPS — до кінця поїздки; шлях від посадки до виходу, підсумок і бали — поки
                ви користуєтесь сервісом, після видалення акаунта — знеособлено, без привʼязки до вас; місце автобуса,
                пораховане з поїздок, — до 30 днів;
              </li>
              <li>звернення до підтримки — до 3 років;</li>
              <li>технічні журнали безпеки — до 12 місяців;</li>
              <li>cookie — до строку дії конкретного cookie або до його видалення користувачем.</li>
            </ul>
          </section>

          <section className="privacy-policy-section" aria-labelledby="privacy-security">
            <h2 id="privacy-security">Захист даних</h2>
            <p>
              Ми застосовуємо розумні організаційні та технічні заходи, щоб уберегти інформацію від втрати,
              несанкціонованого доступу чи зловживання. Жоден вебсервіс не може гарантувати абсолютну безпеку, але
              ми ставимося до захисту даних серйозно.
            </p>
          </section>

          <section className="privacy-policy-section" aria-labelledby="privacy-rights">
            <h2 id="privacy-rights">Ваші права</h2>
            <p>Ви можете:</p>
            <ul className="privacy-policy-list">
              <li>дізнатися, чи обробляємо ми ваші персональні дані та в якому обсязі;</li>
              <li>
                забрати все, що ми знаємо про вас, одним файлом (JSON) — самі, без листа: кнопка «Завантажити мої
                дані» на <a href="/user" className="privacy-policy-link">сторінці профілю</a> після входу через Telegram
                або команда /mydata у боті;
              </li>
              <li>вимагати виправлення неточних даних (ім'я можна змінити на сторінці профілю);</li>
              <li>
                видалити акаунт — там само («Видалити акаунт») або командою /deleteme у боті; що саме стирається —
                у розділі «Строки зберігання» вище;
              </li>
              <li>в певних випадках — вимагати обмеження обробки;</li>
              <li>відкликати згоду на обробку, якщо обробка ґрунтується на згоді.</li>
            </ul>
            <p>
              Часті зупинки планера транспорту зберігаються лише у вашому браузері — їх можна забрати файлом або
              стерти в блоці «Дані відкриті» на <a href="/transport/scheme#open-data" className="privacy-policy-link">схемі маршрутів</a>.
            </p>
            <p>
              Для решти запитів — або якщо входу через Telegram у вас нема — напишіть на{' '}
              <a href={`mailto:${c.email}`} className="privacy-policy-link">
                {c.email}
              </a>
              . Ми відповімо протягом розумного строку після перевірки, що запит надходить від вас (інколи можемо
              попросити мінімальні дані для ідентифікації).
            </p>
            <p>
              Надаючи номер телефону на платформі, ви надаєте згоду на контакт щодо користування сервісом та
              домовленостей між користувачами (дзвінок, SMS, повідомлення в месенджері).
            </p>
          </section>

          <section className="privacy-policy-section" aria-labelledby="privacy-age">
            <h2 id="privacy-age">Вікове обмеження</h2>
            <p>
              Сервіс призначений для користувачів віком 18+. Якщо вам менше 18 років, користування можливе лише за
              згодою законного представника.
            </p>
            <p>
              Виняток — «Маячок»: брати в ньому участь можна з 14 років самостійно (
              <a href={`#${RIDES_RULES_SECTION_ID}`} className="privacy-policy-link">
                правила «Маячка»
              </a>
              ).
            </p>
          </section>

          <section className="privacy-policy-section" aria-labelledby="privacy-changes">
            <h2 id="privacy-changes">Зміни до політики</h2>
            <p>
              Ми можемо час від часу оновлювати цей текст — наприклад, якщо з’являться нові функції сайту або зміниться
              законодавство. Актуальна версія для {hasSeveralDomains ? 'доменів' : 'домену'}{' '}
              <strong>{domainsLabel}</strong> завжди в розділі «Політика конфіденційності» на цій сторінці.
            </p>
          </section>
        </div>

        <section id={TERMS_SECTION_ID} className="company-legal-section" aria-labelledby="terms-heading">
          <h2 id="terms-heading" className="company-legal-h2">
            Умови користування
          </h2>
          <p>
            {hasSeveralDomains ? (
              <>
                Платформа — сайти <strong>{domainsLabel}</strong> — є
              </>
            ) : (
              <>
                Платформа <strong>{domainsLabel}</strong> є
              </>
            )}{' '}
            виключно інформаційним сервісом для встановлення контакту між користувачами щодо спільних поїздок. Сервіс не є перевізником, не надає транспортних послуг і не є
            стороною домовленостей між користувачами.
          </p>
          <ul className="privacy-policy-list">
            <li>
              <strong>Відповідальність користувачів:</strong> користувачі самостійно узгоджують умови поїздки, оплату,
              місце зустрічі та інші деталі домовленості.
            </li>
            <li>
              <strong>Власний ризик:</strong> користувачі самостійно оцінюють надійність один одного та відповідають за
              особисту безпеку під час будь-яких взаємодій.
            </li>
            <li>
              <strong>Без гарантій:</strong> сервіс не гарантує доступність платформи, достовірність оголошень,
              фактичне виконання домовленостей чи безпечність поїздок.
            </li>
            <li>
              <strong>Обмеження відповідальності:</strong> у максимальному обсязі, дозволеному законодавством України,
              сервіс не несе відповідальності за дії/бездіяльність користувачів, включно з водіями і пасажирами, а
              також за прямі чи непрямі збитки, повʼязані з використанням платформи.
            </li>
            <li>
              <strong>Правила користування:</strong> заборонено шахрайство, фейкові оголошення, незаконна діяльність,
              порушення прав третіх осіб і розміщення протиправного контенту.
            </li>
            <li>
              <strong>Модерація:</strong> сервіс має право видаляти контент і блокувати користувачів у разі порушення
              цих умов або вимог закону.
            </li>
            <li>
              <strong>Вирішення спорів:</strong> спори вирішуються шляхом переговорів, а за неможливості — у судах
              України за законодавством України.
            </li>
            <li>
              <strong>Вік:</strong> користування сервісом дозволене з 18 років або за згодою законного представника.
            </li>
          </ul>
        </section>

        <section className="company-legal-highlight" aria-labelledby="disclaimer-heading">
          <h2 id="disclaimer-heading" className="company-legal-highlight__title">
            Важливий дисклеймер
          </h2>
          <p>
            Сервіс не несе відповідальності за дії або бездіяльність користувачів, включно з водіями та пасажирами, а
            також за наслідки будь-яких домовленостей між ними. Кожен користувач діє самостійно, на власний ризик і
            під власну відповідальність.
          </p>
        </section>

        <p className="company-legal-back">
          <Link to="/" className="company-legal-back-link">
            На головну
          </Link>
        </p>
      </div>
    </div>
  );
};
