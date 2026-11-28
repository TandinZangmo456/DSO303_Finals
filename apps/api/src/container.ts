import type { Logger } from "pino";
import type { Env } from "./config/env.js";
import type { PrismaClient } from "./core/db.js";
import type { EmailSender } from "./core/email/email-sender.js";
import type { EventPublisher } from "./core/events/event-publisher.js";
import type { NotifierClient } from "./core/notifier-client.js";
import type { FileStorage } from "./core/storage/index.js";
import { AdminRepository } from "./modules/admin/admin.repository.js";
import { AdminService } from "./modules/admin/admin.service.js";
import { AccessTokens } from "./modules/auth/access-tokens.js";
import { createAuthenticate } from "./modules/auth/auth.middleware.js";
import { AuthRepository } from "./modules/auth/auth.repository.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { DefaultCatalogService } from "./modules/items/catalog.service.js";
import { ItemsRepository } from "./modules/items/items.repository.js";
import { DefaultItemsService } from "./modules/items/items.service.js";
import { LoanJobs } from "./modules/loans/loans.jobs.js";
import { LoansRepository } from "./modules/loans/loans.repository.js";
import { DefaultLoansService } from "./modules/loans/loans.service.js";
import { LoanWriter } from "./modules/loans/loans.writer.js";
import { ReviewsRepository } from "./modules/reviews/reviews.repository.js";
import { ReviewsService } from "./modules/reviews/reviews.service.js";
import { SearchRepository } from "./modules/search/search.repository.js";
import { SearchService } from "./modules/search/search.service.js";
import { TelegramLinkService } from "./modules/users/telegram-link.service.js";
import { UsersAdminRepository, UsersRepository } from "./modules/users/users.repository.js";
import { DefaultUsersService } from "./modules/users/users.service.js";

// Composition root: the ONE place that knows the concrete classes and wires
// them together. Modules receive their dependencies as interfaces. Tests and
// the scheduler call buildContainer with their own adapters.

export interface InfraDeps {
  env: Env;
  logger: Logger;
  prisma: PrismaClient;
  emailSender: EmailSender;
  storage: FileStorage;
  events: EventPublisher;
  notifier: NotifierClient;
}

export function buildContainer(deps: InfraDeps) {
  const { env, logger, prisma, emailSender, storage, events, notifier } = deps;

  // users + auth
  const users = new DefaultUsersService(new UsersRepository(prisma), new UsersAdminRepository(prisma));
  const accessTokens = new AccessTokens(env.JWT_ACCESS_SECRET, env.ACCESS_TOKEN_TTL_SECONDS);
  const auth = new AuthService(
    new AuthRepository(prisma),
    users,
    accessTokens,
    emailSender,
    {
      allowedEmailDomains: env.ALLOWED_EMAIL_DOMAIN,
      webAppUrl: env.WEB_APP_URL.replace(/\/$/, ""),
      refreshTokenTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
    },
    logger.child({ module: "auth" }),
  );
  const authenticate = createAuthenticate(accessTokens, users);
  const telegram = new TelegramLinkService(notifier, {
    botUsername: env.TELEGRAM_BOT_USERNAME,
    secret: env.TELEGRAM_LINK_SECRET,
    ttlMinutes: env.TELEGRAM_LINK_TTL_MINUTES,
  });

  // items + search
  const catalog = new DefaultCatalogService(prisma);
  const items = new DefaultItemsService(
    new ItemsRepository(prisma),
    catalog,
    storage,
    { maxPhotosPerItem: env.MAX_PHOTOS_PER_ITEM },
    logger.child({ module: "items" }),
  );
  const search = new SearchService(new SearchRepository(prisma), items, env.APP_TIMEZONE);

  // loans
  const loansRepo = new LoansRepository(prisma);
  const loanWriter = new LoanWriter(prisma, events, items, users);
  const loans = new DefaultLoansService(loansRepo, loanWriter, items, users, {
    timeZone: env.APP_TIMEZONE,
    bookingHorizonDays: env.BOOKING_HORIZON_DAYS,
  });
  const loanJobs = new LoanJobs(
    loansRepo,
    loanWriter,
    {
      timeZone: env.APP_TIMEZONE,
      reminderDaysBefore: env.REMINDER_DAYS_BEFORE,
      overdueRepeatHours: env.OVERDUE_REPEAT_HOURS,
      returnInspectionHours: env.RETURN_INSPECTION_HOURS,
    },
    logger.child({ module: "loan-jobs" }),
  );
  // items → loans dependency is inverted through a small hook interface.
  items.setLoanHooks(loans);

  // reviews + admin
  const reviews = new ReviewsService(new ReviewsRepository(prisma), loans, users);
  const admin = new AdminService(new AdminRepository(prisma), users, auth, items, catalog, loans);

  return { ...deps, users, auth, accessTokens, authenticate, telegram, catalog, items, search, loans, loanJobs, reviews, admin };
}

export type Container = ReturnType<typeof buildContainer>;
