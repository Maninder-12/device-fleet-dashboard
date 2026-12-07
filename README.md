# Device Fleet Compliance for GitHub Pages

GitHub Actions runs PowerShell at minutes 17 and 47 of each hour and updates a single `index.html`. The page includes store, device group, and compliance filters, an interactive compliance pie chart, separate company and personal views, last check-in, and a remediation CSV export. Use **Snapshot built** to check when the script last fetched the data. Reload the page to see a more recent published snapshot.

## Open the demo

The demo starts with synthetic records and supports local CSV import. Build it with PowerShell 7.4 or later:

```powershell
./scripts/Build-Dashboard.ps1
```

Open `_site/index.html` in a browser. The built output and the live snapshot are ignored by Git.

## Public demo

GitHub Pages serves `docs/index.html` from `main`. The published snapshot includes only platform, management source, and compliance status from the supplied fleet exports. It uses generic row labels and keeps device-level information in local imports. Importing an Intune or Scalefusion CSV updates that source without replacing the other source’s loaded devices. Remediation downloads include only detailed records.

The scheduled workflow below is reserved for private deployments. It verifies the repository and Pages visibility before requesting a Graph token.

## Deploy privately

1. Add this project to a **private organization repository** that can publish private GitHub Pages. In **Settings → Pages**, select **GitHub Actions** as the source and set the **Pages visibility** to **Private**. Check both settings before running the workflow. Access to private Pages follows repository read access.
2. In the Microsoft Entra admin center, create a single-tenant app registration. Under **API permissions**, add **Microsoft Graph → Application permissions → DeviceManagementManagedDevices.Read.All** and have a tenant administrator grant consent.
3. Under **Certificates & secrets → Federated credentials**, add a credential for the repository's default branch. Use issuer `https://token.actions.githubusercontent.com` and audience `api://AzureADTokenExchange`. The Graph build job runs on the branch without a GitHub environment. The Pages deploy job handles publication separately.
   - GitHub's immutable format for newer repositories is `repo:OWNER@OWNER-ID/REPO@REPO-ID:ref:refs/heads/main`. Older repositories with legacy claims use `repo:OWNER/REPO:ref:refs/heads/main`. Replace `main` with your default branch if needed. Use **Other issuer** if you need to enter the exact subject manually. See [GitHub's OIDC subject formats](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims).
4. In the repo, go to **Settings → Secrets and variables → Actions → Variables**. Add `ENTRA_TENANT_ID` with the directory (tenant) ID and `ENTRA_CLIENT_ID` with the application (client) ID. The workflow uses federation and requires no client secret.
5. Open **Actions → Refresh private Intune dashboard → Run workflow** on the default branch. On success, the deployment job links to the dashboard. Open it while signed in and verify the count against Intune. Signed-out visitors should see an access gate.

Scheduled refreshes start after both Entra variables are configured. The workflow verifies privacy before requesting an Intune token and again before deploying. It publishes only the generated HTML as an artifact with one-day retention. If a refresh or privacy check fails, review the workflow run. The last successful page remains available under its configured visibility.

## Store and device groups

Store names and known store codes are read from your device naming convention. Missing stores remain unassigned. The group filter uses Intune device categories and recognizable names such as Clipboard and Zipline by default.

For actual Entra device memberships, list only the groups that should appear in the dashboard in `fleet-config.json`:

```json
{
  "deviceGroups": [
    {"id": "00000000-0000-0000-0000-000000000001", "label": "Clipboard"}
  ]
}
```

Replace the example with the group's Entra object ID. For that optional lookup, grant and consent to the Microsoft Graph application permissions `GroupMember.Read.All` and `Device.Read.All`. The dashboard reports direct memberships for the selected groups. It uses an Intune category or a recognized device label where no configured group matches.

[GitHub Pages visibility](https://docs.github.com/en/enterprise-cloud@latest/pages/getting-started-with-github-pages/changing-the-visibility-of-your-github-pages-site) · [Graph managed device permissions](https://learn.microsoft.com/en-us/graph/api/intune-devices-manageddevice-list?view=graph-rest-1.0) · [Microsoft Entra federated credentials](https://learn.microsoft.com/en-us/entra/workload-id/workload-identity-federation-create-trust)
