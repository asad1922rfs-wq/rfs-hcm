-- Multi-currency daily sales tracking (Suheb and Freelance departments).
CREATE TABLE IF NOT EXISTS `SaleEntry` (
    `id` VARCHAR(191) NOT NULL,
    `saleDate` DATE NOT NULL,
    `department` ENUM('SUHEB', 'FREELANCE') NOT NULL,
    `client` VARCHAR(200) NOT NULL,
    `platform` VARCHAR(80) NULL,
    `currency` ENUM('USD', 'GBP', 'EUR') NOT NULL,
    `grossAmount` DECIMAL(14, 2) NOT NULL,
    `taxAmount` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `vatAmount` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `feeAmount` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `fxRate` DECIMAL(16, 8) NOT NULL,
    `fxSource` VARCHAR(10) NOT NULL,
    `fxFetchedAt` DATETIME(3) NULL,
    `netUsd` DECIMAL(14, 2) NOT NULL,
    `notes` VARCHAR(500) NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `updatedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `SaleEntry_saleDate_idx`(`saleDate`),
    INDEX `SaleEntry_department_saleDate_idx`(`department`, `saleDate`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
