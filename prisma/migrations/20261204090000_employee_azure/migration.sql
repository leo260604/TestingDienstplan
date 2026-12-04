-- Verknüpfung mit Microsoft Entra ID (Azure AD)
ALTER TABLE "Employee" ADD COLUMN "azureId" TEXT;
ALTER TABLE "Employee" ADD COLUMN "azureSyncedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Employee_azureId_key" ON "Employee"("azureId");
