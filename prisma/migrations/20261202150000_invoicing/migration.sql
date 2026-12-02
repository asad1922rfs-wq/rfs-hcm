-- Clients, invoices, invoice lines, payments and invoicing settings.
CREATE TABLE `Client` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(200) NOT NULL,
    `contactName` VARCHAR(120) NULL,
    `email` VARCHAR(160) NULL,
    `phone` VARCHAR(40) NULL,
    `address` VARCHAR(500) NULL,
    `country` VARCHAR(80) NULL,
    `taxNumber` VARCHAR(60) NULL,
    `currency` ENUM('USD', 'GBP', 'EUR') NOT NULL DEFAULT 'GBP',
    `paymentTermsDays` INTEGER NOT NULL DEFAULT 0,
    `department` ENUM('FRONT', 'FREELANCE') NOT NULL DEFAULT 'FRONT',
    `ownerEmployeeId` VARCHAR(191) NULL,
    `notes` VARCHAR(1000) NULL,
    `archivedAt` DATETIME(3) NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    INDEX `Client_name_idx`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `Invoice` (
    `id` VARCHAR(191) NOT NULL,
    `number` VARCHAR(40) NULL,
    `clientId` VARCHAR(191) NOT NULL,
    `currency` ENUM('USD', 'GBP', 'EUR') NOT NULL,
    `issueDate` DATE NOT NULL,
    `dueDate` DATE NOT NULL,
    `status` ENUM('DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
    `department` ENUM('FRONT', 'FREELANCE') NOT NULL DEFAULT 'FRONT',
    `salespersonId` VARCHAR(191) NULL,
    `subtotal` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `taxTotal` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `total` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `amountPaid` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `comments` TEXT NULL,
    `snapshot` JSON NULL,
    `issuedAt` DATETIME(3) NULL,
    `issuedById` VARCHAR(191) NULL,
    `sentAt` DATETIME(3) NULL,
    `cancelledAt` DATETIME(3) NULL,
    `cancelReason` VARCHAR(500) NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `Invoice_number_key`(`number`),
    INDEX `Invoice_status_dueDate_idx`(`status`, `dueDate`),
    INDEX `Invoice_clientId_idx`(`clientId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `InvoiceLine` (
    `id` VARCHAR(191) NOT NULL,
    `invoiceId` VARCHAR(191) NOT NULL,
    `position` INTEGER NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `description` VARCHAR(500) NULL,
    `quantity` DECIMAL(10, 2) NOT NULL,
    `unitPrice` DECIMAL(14, 2) NOT NULL,
    `taxRate` DECIMAL(5, 2) NOT NULL DEFAULT 0,
    `amount` DECIMAL(14, 2) NOT NULL,
    `taxAmount` DECIMAL(14, 2) NOT NULL,
    INDEX `InvoiceLine_invoiceId_position_idx`(`invoiceId`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `InvoicePayment` (
    `id` VARCHAR(191) NOT NULL,
    `invoiceId` VARCHAR(191) NOT NULL,
    `paidOn` DATE NOT NULL,
    `amount` DECIMAL(14, 2) NOT NULL,
    `feeAmount` DECIMAL(14, 2) NOT NULL DEFAULT 0,
    `method` VARCHAR(30) NOT NULL,
    `reference` VARCHAR(120) NULL,
    `notes` VARCHAR(500) NULL,
    `saleEntryId` VARCHAR(191) NULL,
    `recordedById` VARCHAR(191) NOT NULL,
    `reversedAt` DATETIME(3) NULL,
    `reversedById` VARCHAR(191) NULL,
    `reverseNote` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE INDEX `InvoicePayment_saleEntryId_key`(`saleEntryId`),
    INDEX `InvoicePayment_invoiceId_idx`(`invoiceId`),
    INDEX `InvoicePayment_method_reference_idx`(`method`, `reference`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `InvoiceSetting` (
    `id` VARCHAR(191) NOT NULL,
    `issuerName` VARCHAR(200) NOT NULL,
    `issuerAddress` VARCHAR(500) NULL,
    `vatNumber` VARCHAR(60) NULL,
    `companyNumber` VARCHAR(60) NULL,
    `email` VARCHAR(160) NULL,
    `phone` VARCHAR(40) NULL,
    `website` VARCHAR(200) NULL,
    `numberPrefix` VARCHAR(20) NOT NULL DEFAULT 'INV-',
    `nextNumber` INTEGER NOT NULL DEFAULT 1,
    `defaultTermsDays` INTEGER NOT NULL DEFAULT 0,
    `defaultTaxRate` DECIMAL(5, 2) NOT NULL DEFAULT 20,
    `footerNote` VARCHAR(500) NULL,
    `bankDetailsEnc` TEXT NULL,
    `updatedById` VARCHAR(191) NULL,
    `updatedAt` DATETIME(3) NOT NULL,
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `Client` ADD CONSTRAINT `Client_ownerEmployeeId_fkey` FOREIGN KEY (`ownerEmployeeId`) REFERENCES `Employee`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `Invoice` ADD CONSTRAINT `Invoice_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `Client`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `Invoice` ADD CONSTRAINT `Invoice_salespersonId_fkey` FOREIGN KEY (`salespersonId`) REFERENCES `Employee`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `InvoiceLine` ADD CONSTRAINT `InvoiceLine_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `Invoice`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `InvoicePayment` ADD CONSTRAINT `InvoicePayment_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `Invoice`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `InvoicePayment` ADD CONSTRAINT `InvoicePayment_saleEntryId_fkey` FOREIGN KEY (`saleEntryId`) REFERENCES `SaleEntry`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
