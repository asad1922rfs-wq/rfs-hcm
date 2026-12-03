-- AlterTable
ALTER TABLE `SaleEntry` ADD COLUMN `receivedAmount` DECIMAL(14, 2) NULL,
    ADD COLUMN `receivedCurrency` ENUM('USD', 'GBP', 'EUR') NULL;

