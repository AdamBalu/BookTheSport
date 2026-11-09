<#-- Page frame of every login page (design §5, screen-sign-in). header="centered": logo, title and caption centred
     (sign-in); header="plain": title and caption left, the wordmark in the phone app bar (sign-up). hideWarnings drops
     the required-action warning on pages whose caption already says what to do. backUrl is the app-bar back target;
     without one the back button is not rendered. A "title" section gives a plain-text <title> where the header is HTML.
     data-bts-centre-name / data-bts-centre-logo mark the slots js/centre-look.js fills with the centre's name and logo
     (or initials); "BookTheSport" and "BTS" stay when there is no centre look. data-bts-client is the client of the
     authentication session (server-side, not the URL); js/centre-look.js applies a look only for bookthesport-web. -->
<#macro registrationLayout bodyClass="" displayInfo=false displayMessage=true displayRequiredFields=false header="centered" hideWarnings=false backUrl="">
<#assign titleHtml><#nested "header"></#assign>
<#assign subtitleHtml><#nested "subtitle"></#assign>
<#assign documentTitle><#nested "title"></#assign>
<#if !documentTitle?markup_string?trim?has_content><#assign documentTitle = titleHtml></#if>
<#assign hasSubtitle = subtitleHtml?markup_string?trim?has_content>
<!DOCTYPE html>
<html lang="${lang}" data-bts-page="${pageId}" data-bts-client="${(client.clientId)!''}">
<head>
    <meta charset="utf-8">
    <#if properties.meta?has_content>
        <#list properties.meta?split(' ') as meta>
            <meta name="${meta?split('==')[0]}" content="${meta?split('==')[1]}"/>
        </#list>
    </#if>
    <meta name="robots" content="noindex, nofollow">
    <title>${documentTitle?markup_string?trim?no_esc} · ${msg("btsBrand")}</title>
    <#list properties.styles?split(' ') as style>
        <link href="${url.resourcesPath}/${style}" rel="stylesheet"/>
    </#list>
    <#-- The centre's look (centre-look design §6): synchronous, so a cached look applies before the first paint. -->
    <#list properties.scripts?split(' ') as script>
        <script src="${url.resourcesPath}/${script}"></script>
    </#list>
</head>
<body class="bts-body ${bodyClass}" data-page-id="login-${pageId}">
<svg class="bts-sprite" aria-hidden="true" focusable="false">
    <symbol id="i-chev-l" viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></symbol>
    <symbol id="i-mail" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M4 7l8 6 8-6"/></symbol>
    <symbol id="i-lock" viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="10" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></symbol>
    <symbol id="i-info" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/></symbol>
    <symbol id="i-alert" viewBox="0 0 24 24"><path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/></symbol>
    <symbol id="i-check" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></symbol>
</svg>
<#-- screen-sign-in BG3 "Court in perspective" (docs/html/files/mockups.html, sign-in-bg): one court seen from behind the
     baseline, in the centre accent at 4 % (dark 5 %), behind the page. Phone and wide drawings as the mockup's frames. -->
<div class="bts-court" aria-hidden="true">
    <svg class="bts-court-art bts-court-phone" viewBox="0 0 390 780" preserveAspectRatio="xMidYMax slice" focusable="false"><path d="M-589.3 999.9L45 70M979.3 999.9L345 70M-393.4 999.9L82.4 70M783.4 999.9L307.6 70M-589.3 999.9L979.3 999.9M45 70L345 70M-102.8 432.1L492.8 432.1M56.6 120.5L333.4 120.5M195 432.1L195 120.5M195 999.9L195 941.7M195 70L195 72.3M-98.9 219.3L488.9 219.3M-98.9 219.3L-98.9 170.2M488.9 219.3L488.9 170.2M-98.9 170.2Q195 184.4 488.9 170.2"/></svg>
    <svg class="bts-court-art bts-court-wide" viewBox="0 0 1320 780" preserveAspectRatio="xMidYMax slice" focusable="false"><path d="M-567.4 1080L362.7 110M1887.4 1080L957.3 110M-260.8 1080L437 110M1580.8 1080L883 110M-567.4 1080L1887.4 1080M362.7 110L957.3 110M125.3 543.3L1194.7 543.3M389.7 175.7L930.3 175.7M660 543.3L660 175.7M660 1080L660 1031.4M660 110L660 113M101.5 299.1L1218.5 299.1M101.5 299.1L101.5 205.8M1218.5 299.1L1218.5 205.8M101.5 205.8Q660 233 1218.5 205.8"/></svg>
</div>
<#-- BG3 lights (owner 2026-10-30): three faint points in the accent run along the court lines with a short trail
     (a head and 38 soft trailing beads that merge into one streak). Pure CSS (bts.css), so the script CSP is untouched;
     hidden under prefers-reduced-motion. -->
<div class="bts-lights" aria-hidden="true">
<#list ["phone", "wide"] as layout>
    <div class="bts-lights-stage bts-lights-${layout}"><#list ["a", "b", "c"] as light><span class="bts-light bts-light-${light}"><#list 1..39 as bead><i></i></#list></span></#list></div>
</#list>
</div>
<div class="bts-page bts-header-${header}">
    <header class="bts-topbar">
        <span class="bts-logo"><i aria-hidden="true" data-bts-centre-logo="sm">${msg("btsBrandInitials")}</i><span data-bts-centre-name><span class="bts-visually-hidden">${msg("btsBrand")}</span><span class="bts-wordmark" aria-hidden="true">${msg("btsBrandFirst")}<span class="bts-wordmark-quiet">${msg("btsBrandMiddle")}</span>${msg("btsBrandLast")}</span></span></span>
    </header>
    <main class="bts-main">
        <div class="bts-appbar">
            <#if backUrl?has_content>
                <a class="bts-icon-btn" href="${backUrl}" aria-label="${msg("btsBack")}">
                    <svg class="bts-icon" aria-hidden="true"><use href="#i-chev-l"/></svg>
                </a>
            </#if>
            <#if header = "plain">
                <span class="bts-logo"><i aria-hidden="true" data-bts-centre-logo="sm">${msg("btsBrandInitials")}</i><span data-bts-centre-name><span class="bts-visually-hidden">${msg("btsBrand")}</span><span class="bts-wordmark" aria-hidden="true">${msg("btsBrandFirst")}<span class="bts-wordmark-quiet">${msg("btsBrandMiddle")}</span>${msg("btsBrandLast")}</span></span></span>
            </#if>
        </div>
        <div class="bts-card">
            <#if header = "plain">
                <div class="bts-stack bts-stack-tight">
                    <h1 class="bts-title">${titleHtml}</h1>
                    <#if hasSubtitle><p class="bts-cap">${subtitleHtml}</p></#if>
                </div>
            <#else>
                <div class="bts-stack bts-head-center">
                    <span class="bts-logo-lg" aria-hidden="true" data-bts-centre-logo="lg">${msg("btsBrandInitials")}</span>
                    <h1 class="bts-title">${titleHtml}</h1>
                    <#if hasSubtitle><p class="bts-cap">${subtitleHtml}</p><#else><p class="bts-cap" data-bts-centre-name>${msg("btsBrand")}</p></#if>
                </div>
            </#if>

            <#if displayMessage && message?has_content && (message.type != 'warning' || !(isAppInitiatedAction?? || hideWarnings))>
                <div class="bts-alert bts-alert-${message.type}" role="<#if message.type = 'error'>alert<#else>status</#if>">
                    <svg class="bts-icon" aria-hidden="true"><use href="#i-<#if message.type = 'success'>check<#elseif message.type = 'info'>info<#else>alert</#if>"/></svg>
                    <p class="bts-cap">${kcSanitize(message.summary)?no_esc}</p>
                </div>
            </#if>

            <#nested "form">

            <#if auth?has_content && auth.showTryAnotherWayLink()>
                <form id="kc-select-try-another-way-form" action="${url.loginAction}" method="post">
                    <input type="hidden" name="tryAnotherWay" value="on"/>
                    <button type="submit" class="bts-btn bts-btn-text bts-btn-sm">${msg("doTryAnotherWay")}</button>
                </form>
            </#if>
        </div>
        <#if displayInfo>
            <div class="bts-after"><#nested "info"></div>
        </#if>
    </main>
</div>
<#-- Dev realm only (realm-export.json sets btsTestGuide); a production realm has no such attribute, so nothing renders. -->
<#if ((realm.attributes.btsTestGuide)!'') == 'true'><#include "bts-test-guide.ftl"></#if>
</body>
</html>
</#macro>
