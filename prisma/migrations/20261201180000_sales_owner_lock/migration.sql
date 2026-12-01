-- Departments: Suheb becomes Front Sales (table has no sales rows yet).
ALTER TABLE `SaleEntry` MODIFY `department` ENUM('FRONT', 'FREELANCE') NOT NULL;

-- Sales: salesperson (owner), status, contact/project/channel details, bank fee, dates; monthly lock.
ALTER TABLE `SaleEntry`
    ADD COLUMN `status` ENUM('RECEIVED', 'PENDING', 'ONGOING') NOT NULL DEFAULT 'RECEIVED',
    ADD COLUMN `ownerEmployeeId` VARCHAR(191) NULL,
    ADD COLUMN `contactPhone` VARCHAR(40) NULL,
    ADD COLUMN `contactEmail` VARCHAR(120) NULL,
    ADD COLUMN `project` VARCHAR(200) NULL,
    ADD COLUMN `website` VARCHAR(200) NULL,
    ADD COLUMN `milestoneId` VARCHAR(40) NULL,
    ADD COLUMN `paymentMode` VARCHAR(40) NULL,
    ADD COLUMN `account` VARCHAR(60) NULL,
    ADD COLUMN `bankFeeAmount` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `deliveryDate` DATE NULL,
    ADD COLUMN `paymentDate` DATE NULL,
    ADD COLUMN `reference` VARCHAR(120) NULL;

CREATE INDEX `SaleEntry_ownerEmployeeId_saleDate_idx` ON `SaleEntry`(`ownerEmployeeId`, `saleDate`);
ALTER TABLE `SaleEntry` ADD CONSTRAINT `SaleEntry_ownerEmployeeId_fkey` FOREIGN KEY (`ownerEmployeeId`) REFERENCES `Employee`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE `SalesMonthLock` (
    `id` VARCHAR(191) NOT NULL,
    `year` INTEGER NOT NULL,
    `month` INTEGER NOT NULL,
    `lockedById` VARCHAR(191) NOT NULL,
    `lockedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `SalesMonthLock_year_month_key`(`year`, `month`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
