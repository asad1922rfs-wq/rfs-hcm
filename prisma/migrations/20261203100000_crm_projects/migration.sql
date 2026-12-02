-- AlterTable
ALTER TABLE `Invoice` ADD COLUMN `dealId` VARCHAR(191) NULL,
    ADD COLUMN `projectId` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `CrmCounter` (
    `key` VARCHAR(20) NOT NULL,
    `next` INTEGER NOT NULL DEFAULT 1,

    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmLead` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(20) NOT NULL,
    `name` VARCHAR(160) NOT NULL,
    `companyName` VARCHAR(200) NULL,
    `email` VARCHAR(160) NULL,
    `phone` VARCHAR(40) NULL,
    `country` VARCHAR(80) NULL,
    `city` VARCHAR(80) NULL,
    `website` VARCHAR(200) NULL,
    `source` VARCHAR(40) NOT NULL,
    `service` VARCHAR(200) NULL,
    `budget` DECIMAL(14, 2) NULL,
    `currency` ENUM('USD', 'GBP', 'EUR') NOT NULL DEFAULT 'GBP',
    `ownerEmployeeId` VARCHAR(191) NULL,
    `status` ENUM('NEW', 'CONTACTED', 'QUALIFIED', 'CONVERTED', 'LOST') NOT NULL DEFAULT 'NEW',
    `priority` ENUM('LOW', 'MEDIUM', 'HIGH') NOT NULL DEFAULT 'MEDIUM',
    `notes` TEXT NULL,
    `nextFollowUpAt` DATE NULL,
    `lostReason` VARCHAR(500) NULL,
    `clientId` VARCHAR(191) NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CrmLead_code_key`(`code`),
    INDEX `CrmLead_status_ownerEmployeeId_idx`(`status`, `ownerEmployeeId`),
    INDEX `CrmLead_email_idx`(`email`),
    INDEX `CrmLead_phone_idx`(`phone`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmDeal` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(20) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `clientId` VARCHAR(191) NOT NULL,
    `leadId` VARCHAR(191) NULL,
    `stage` ENUM('DISCOVERY', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST') NOT NULL DEFAULT 'DISCOVERY',
    `position` INTEGER NOT NULL DEFAULT 0,
    `value` DECIMAL(14, 2) NOT NULL,
    `currency` ENUM('USD', 'GBP', 'EUR') NOT NULL,
    `probability` INTEGER NOT NULL DEFAULT 20,
    `expectedCloseDate` DATE NULL,
    `ownerEmployeeId` VARCHAR(191) NULL,
    `services` VARCHAR(300) NULL,
    `description` TEXT NULL,
    `wonAt` DATETIME(3) NULL,
    `lostAt` DATETIME(3) NULL,
    `lostReason` VARCHAR(500) NULL,
    `stageChangedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CrmDeal_code_key`(`code`),
    INDEX `CrmDeal_stage_position_idx`(`stage`, `position`),
    INDEX `CrmDeal_ownerEmployeeId_idx`(`ownerEmployeeId`),
    INDEX `CrmDeal_clientId_idx`(`clientId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CrmActivity` (
    `id` VARCHAR(191) NOT NULL,
    `type` ENUM('CALL', 'EMAIL', 'MEETING', 'WHATSAPP', 'NOTE', 'FOLLOW_UP', 'PROPOSAL') NOT NULL,
    `subject` VARCHAR(200) NOT NULL,
    `body` TEXT NULL,
    `dueAt` DATETIME(3) NULL,
    `doneAt` DATETIME(3) NULL,
    `assigneeEmployeeId` VARCHAR(191) NULL,
    `leadId` VARCHAR(191) NULL,
    `dealId` VARCHAR(191) NULL,
    `clientId` VARCHAR(191) NULL,
    `projectId` VARCHAR(191) NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CrmActivity_assigneeEmployeeId_doneAt_dueAt_idx`(`assigneeEmployeeId`, `doneAt`, `dueAt`),
    INDEX `CrmActivity_leadId_idx`(`leadId`),
    INDEX `CrmActivity_dealId_idx`(`dealId`),
    INDEX `CrmActivity_projectId_idx`(`projectId`),
    INDEX `CrmActivity_clientId_idx`(`clientId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Project` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(20) NOT NULL,
    `name` VARCHAR(200) NOT NULL,
    `clientId` VARCHAR(191) NOT NULL,
    `dealId` VARCHAR(191) NULL,
    `description` TEXT NULL,
    `contractValue` DECIMAL(14, 2) NULL,
    `currency` ENUM('USD', 'GBP', 'EUR') NOT NULL,
    `managerEmployeeId` VARCHAR(191) NULL,
    `status` ENUM('NOT_STARTED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'NOT_STARTED',
    `startDate` DATE NULL,
    `deadline` DATE NULL,
    `paymentTerms` VARCHAR(300) NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Project_code_key`(`code`),
    INDEX `Project_status_idx`(`status`),
    INDEX `Project_clientId_idx`(`clientId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ProjectMember` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `employeeId` VARCHAR(191) NOT NULL,
    `role` VARCHAR(80) NULL,

    UNIQUE INDEX `ProjectMember_projectId_employeeId_key`(`projectId`, `employeeId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ProjectMilestone` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `dueDate` DATE NULL,
    `amount` DECIMAL(14, 2) NULL,
    `doneAt` DATETIME(3) NULL,
    `position` INTEGER NOT NULL DEFAULT 0,

    INDEX `ProjectMilestone_projectId_idx`(`projectId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ProjectTask` (
    `id` VARCHAR(191) NOT NULL,
    `projectId` VARCHAR(191) NOT NULL,
    `milestoneId` VARCHAR(191) NULL,
    `title` VARCHAR(200) NOT NULL,
    `description` TEXT NULL,
    `assigneeEmployeeId` VARCHAR(191) NULL,
    `status` ENUM('TODO', 'IN_PROGRESS', 'DONE') NOT NULL DEFAULT 'TODO',
    `priority` ENUM('LOW', 'MEDIUM', 'HIGH') NOT NULL DEFAULT 'MEDIUM',
    `dueDate` DATE NULL,
    `doneAt` DATETIME(3) NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `ProjectTask_projectId_status_idx`(`projectId`, `status`),
    INDEX `ProjectTask_assigneeEmployeeId_status_idx`(`assigneeEmployeeId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Invoice` ADD CONSTRAINT `Invoice_dealId_fkey` FOREIGN KEY (`dealId`) REFERENCES `CrmDeal`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Invoice` ADD CONSTRAINT `Invoice_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmLead` ADD CONSTRAINT `CrmLead_ownerEmployeeId_fkey` FOREIGN KEY (`ownerEmployeeId`) REFERENCES `Employee`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmLead` ADD CONSTRAINT `CrmLead_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `Client`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmDeal` ADD CONSTRAINT `CrmDeal_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `Client`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmDeal` ADD CONSTRAINT `CrmDeal_leadId_fkey` FOREIGN KEY (`leadId`) REFERENCES `CrmLead`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmDeal` ADD CONSTRAINT `CrmDeal_ownerEmployeeId_fkey` FOREIGN KEY (`ownerEmployeeId`) REFERENCES `Employee`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmActivity` ADD CONSTRAINT `CrmActivity_assigneeEmployeeId_fkey` FOREIGN KEY (`assigneeEmployeeId`) REFERENCES `Employee`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmActivity` ADD CONSTRAINT `CrmActivity_leadId_fkey` FOREIGN KEY (`leadId`) REFERENCES `CrmLead`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmActivity` ADD CONSTRAINT `CrmActivity_dealId_fkey` FOREIGN KEY (`dealId`) REFERENCES `CrmDeal`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmActivity` ADD CONSTRAINT `CrmActivity_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `Client`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CrmActivity` ADD CONSTRAINT `CrmActivity_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Project` ADD CONSTRAINT `Project_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `Client`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Project` ADD CONSTRAINT `Project_dealId_fkey` FOREIGN KEY (`dealId`) REFERENCES `CrmDeal`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Project` ADD CONSTRAINT `Project_managerEmployeeId_fkey` FOREIGN KEY (`managerEmployeeId`) REFERENCES `Employee`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProjectMember` ADD CONSTRAINT `ProjectMember_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProjectMember` ADD CONSTRAINT `ProjectMember_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProjectMilestone` ADD CONSTRAINT `ProjectMilestone_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProjectTask` ADD CONSTRAINT `ProjectTask_projectId_fkey` FOREIGN KEY (`projectId`) REFERENCES `Project`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProjectTask` ADD CONSTRAINT `ProjectTask_milestoneId_fkey` FOREIGN KEY (`milestoneId`) REFERENCES `ProjectMilestone`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProjectTask` ADD CONSTRAINT `ProjectTask_assigneeEmployeeId_fkey` FOREIGN KEY (`assigneeEmployeeId`) REFERENCES `Employee`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

