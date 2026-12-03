-- AlterTable
ALTER TABLE `Invoice` ADD COLUMN `bankId` VARCHAR(191) NULL,
    ADD COLUMN `companyId` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `InvoiceCompany` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(200) NOT NULL,
    `address` VARCHAR(500) NULL,
    `vatNumber` VARCHAR(60) NULL,
    `companyNumber` VARCHAR(60) NULL,
    `email` VARCHAR(160) NULL,
    `phone` VARCHAR(40) NULL,
    `website` VARCHAR(200) NULL,
    `logoPath` VARCHAR(120) NULL,
    `numberPrefix` VARCHAR(20) NOT NULL DEFAULT 'INV-',
    `nextNumber` INTEGER NOT NULL DEFAULT 1,
    `defaultTermsDays` INTEGER NOT NULL DEFAULT 0,
    `defaultTaxRate` DECIMAL(5, 2) NOT NULL DEFAULT 20,
    `footerNote` VARCHAR(500) NULL,
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `updatedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `InvoiceBank` (
    `id` VARCHAR(191) NOT NULL,
    `companyId` VARCHAR(191) NOT NULL,
    `label` VARCHAR(80) NOT NULL,
    `currency` ENUM('USD', 'GBP', 'EUR') NOT NULL,
    `detailsEnc` TEXT NOT NULL,
    `isDefault` BOOLEAN NOT NULL DEFAULT false,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `InvoiceBank_companyId_currency_idx`(`companyId`, `currency`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SalesRateSetting` (
    `id` VARCHAR(191) NOT NULL,
    `mode` VARCHAR(10) NOT NULL DEFAULT 'LIVE',
    `gbpRate` DECIMAL(16, 8) NULL,
    `eurRate` DECIMAL(16, 8) NULL,
    `updatedById` VARCHAR(191) NULL,
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Invoice` ADD CONSTRAINT `Invoice_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `InvoiceCompany`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Invoice` ADD CONSTRAINT `Invoice_bankId_fkey` FOREIGN KEY (`bankId`) REFERENCES `InvoiceBank`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `InvoiceBank` ADD CONSTRAINT `InvoiceBank_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `InvoiceCompany`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

