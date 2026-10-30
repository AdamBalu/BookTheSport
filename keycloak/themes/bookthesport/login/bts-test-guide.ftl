<#-- Dev only: the "?" test-account panel of the sign-in pages (the web's "Jak testovat" launcher, shortened). template.ftl
     includes it only when the realm attribute btsTestGuide is "true", which only keycloak/realm-export.json (the dev
     realm) sets. It renders hidden; js/test-guide.js shows it only on a local dev host (localhost, 127.0.0.1, *.localhost,
     *.test) and removes it anywhere else. The accounts come from bts-test-accounts.ftl, generated from
     docs/testing-guide.md §1. No inline script or handler: the realm's CSP is script-src 'self'. -->
<#include "bts-test-accounts.ftl">
<#macro copyable value>
    <span class="bts-guide-value">
        <code>${value}</code>
        <button type="button" class="bts-icon-btn bts-guide-copy" data-bts-copy="${value}"
            aria-label="${msg("btsTestGuideCopy", value)}" data-bts-copied-label="${msg("btsTestGuideCopied")}">
            <svg class="bts-icon" aria-hidden="true"><use href="#i-copy"/></svg>
        </button>
    </span>
</#macro>
<div class="bts-guide" data-bts-test-guide hidden>
    <svg class="bts-sprite" aria-hidden="true" focusable="false">
        <symbol id="i-question" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01"/></symbol>
        <symbol id="i-copy" viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3"/></symbol>
        <symbol id="i-close" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></symbol>
    </svg>
    <button type="button" class="bts-guide-launcher" data-bts-guide-open aria-haspopup="dialog" aria-label="${msg("btsTestGuideTitle")}">
        <svg class="bts-icon" aria-hidden="true"><use href="#i-question"/></svg>
    </button>
    <dialog class="bts-guide-panel" aria-label="${msg("btsTestGuideTitle")}">
        <div class="bts-guide-body">
            <div class="bts-guide-head">
                <h2 class="bts-guide-title">${msg("btsTestGuideTitle")}</h2>
                <button type="button" class="bts-icon-btn" data-bts-guide-close aria-label="${msg("btsTestGuideClose")}">
                    <svg class="bts-icon" aria-hidden="true"><use href="#i-close"/></svg>
                </button>
            </div>
            <p class="bts-cap">${msg("btsTestGuidePassword")}</p>
            <h3 class="bts-guide-heading">${msg("btsTestGuideStaff")}</h3>
            <p class="bts-cap">${msg("btsTestGuideStaffHint")}</p>
            <ul class="bts-guide-list">
                <#list btsTestStaff as account>
                    <li><@copyable value=account.user/><@copyable value=account.key/></li>
                </#list>
            </ul>
            <h3 class="bts-guide-heading">${msg("btsTestGuideCustomers")}</h3>
            <ul class="bts-guide-list">
                <#list btsTestCustomers as account>
                    <li><@copyable value=account.user/><span class="bts-cap bts-guide-note">${account.note}</span></li>
                </#list>
            </ul>
            <p class="bts-cap bts-guide-more"><span data-bts-guide-home>${msg("btsTestGuideMore")}</span></p>
        </div>
    </dialog>
</div>
<script src="${url.resourcesPath}/js/test-guide.js"></script>
