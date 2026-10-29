<#import "template.ftl" as layout>
<#import "bts-fields.ftl" as fields>
<@layout.registrationLayout displayMessage=!messagesPerField.existsError('password','password-confirm') hideWarnings=true; section>
    <#if section = "header">
        ${msg("btsUpdatePasswordTitle")}
    <#elseif section = "subtitle">
        ${msg("btsUpdatePasswordSubtitle")}
    <#elseif section = "form">
        <form id="kc-passwd-update-form" class="bts-form bts-form-fill" action="${url.loginAction}" method="post" onsubmit="login.disabled = true; return true;">
            <div class="bts-stack">
                <@fields.input name="password-new" label=msg("passwordNew") type="password" autocomplete="new-password"
                    autofocus=true hint=msg("btsPasswordHint") errorFields=['password']/>
                <@fields.input name="password-confirm" label=msg("passwordConfirm") type="password" autocomplete="new-password"
                    errorFields=['password-confirm']/>
                <#-- A new password ends every other session, an attacker's included. -->
                <input type="hidden" name="logout-sessions" value="on"/>
            </div>
            <div class="bts-stack">
                <button class="bts-btn bts-btn-block" name="login" type="submit">${msg("btsSavePassword")}</button>
                <#if isAppInitiatedAction??>
                    <button class="bts-btn bts-btn-secondary bts-btn-block" name="cancel-aia" value="true" type="submit">${msg("doCancel")}</button>
                </#if>
            </div>
        </form>
    </#if>
</@layout.registrationLayout>
