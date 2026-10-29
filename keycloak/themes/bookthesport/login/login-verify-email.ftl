<#import "template.ftl" as layout>
<@layout.registrationLayout hideWarnings=true; section>
    <#if section = "header">
        ${msg("btsVerifyEmailTitle")}
    <#elseif section = "form">
        <div class="bts-stack">
            <p class="bts-text bts-center">
                <#if verifyEmail??>${msg("btsVerifyEmailSent", verifyEmail)}<#else>${msg("btsVerifyEmailSend", user.email)}</#if>
            </p>
            <#if isAppInitiatedAction??>
                <form id="kc-verify-email-form" class="bts-stack" action="${url.loginAction}" method="post">
                    <button class="bts-btn bts-btn-block" type="submit"><#if verifyEmail??>${msg("emailVerifyResend")}<#else>${msg("emailVerifySend")}</#if></button>
                    <button class="bts-btn bts-btn-secondary bts-btn-block" type="submit" name="cancel-aia" value="true" formnovalidate>${msg("doCancel")}</button>
                </form>
            <#else>
                <p class="bts-cap bts-center">${msg("btsVerifyEmailMissing")} <a class="bts-link" href="${url.loginAction}">${msg("btsVerifyEmailResend")}</a></p>
            </#if>
        </div>
    </#if>
</@layout.registrationLayout>
