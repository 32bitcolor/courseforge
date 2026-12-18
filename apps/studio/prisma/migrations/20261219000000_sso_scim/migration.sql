-- AlterTable
ALTER TABLE "OAuthClient" ADD COLUMN     "secretHash" TEXT;

-- AlterTable
ALTER TABLE "OrgSettings" ADD COLUMN     "roleGroups" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "scimTokenCreatedAt" TIMESTAMP(3),
ADD COLUMN     "scimTokenHash" TEXT,
ADD COLUMN     "scimTokenPrefix" TEXT,
ADD COLUMN     "ssoAuthMethod" TEXT NOT NULL DEFAULT 'client_secret_post',
ADD COLUMN     "ssoAutoCreate" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "ssoButtonLabel" TEXT NOT NULL DEFAULT 'Sign in with SSO',
ADD COLUMN     "ssoClientId" TEXT,
ADD COLUMN     "ssoClientSecret" TEXT,
ADD COLUMN     "ssoDefaultRole" "Role" NOT NULL DEFAULT 'EDITOR',
ADD COLUMN     "ssoEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "ssoGroupsClaim" TEXT NOT NULL DEFAULT 'groups',
ADD COLUMN     "ssoIssuer" TEXT,
ADD COLUMN     "ssoPasswordSignIn" TEXT NOT NULL DEFAULT 'everyone',
ADD COLUMN     "ssoScopes" TEXT NOT NULL DEFAULT 'openid email profile';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "scimExternalId" TEXT,
ADD COLUMN     "scimManaged" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "ssoSubject" TEXT;

-- CreateTable
CREATE TABLE "ScimGroup" (
    "id" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "externalId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScimGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_ScimGroupToUser" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_ScimGroupToUser_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE INDEX "_ScimGroupToUser_B_index" ON "_ScimGroupToUser"("B");

-- CreateIndex
CREATE UNIQUE INDEX "User_ssoSubject_key" ON "User"("ssoSubject");

-- AddForeignKey
ALTER TABLE "_ScimGroupToUser" ADD CONSTRAINT "_ScimGroupToUser_A_fkey" FOREIGN KEY ("A") REFERENCES "ScimGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_ScimGroupToUser" ADD CONSTRAINT "_ScimGroupToUser_B_fkey" FOREIGN KEY ("B") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
