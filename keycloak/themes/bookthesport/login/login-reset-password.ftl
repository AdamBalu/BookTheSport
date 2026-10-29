<#import "template.ftl" as layout>
<#import "bts-fields.ftl" as fields>
<@layout.registrationLayout displayMessage=!messagesPerField.existsError('username') backUrl=url.loginUrl; section>
    <#if section = "header">
        ${msg("btsResetTitle")}
    <#elseif section = "subtitle">
        ${msg("btsResetSubtitle")}
    <#elseif section = "form">
        <form id="kc-reset-password-form" class="bts-form bts-form-fill" action="${url.loginAction}" method="post" onsubmit="send.disabled = true; return true;">
            <div class="bts-stack">
                <@fields.input name="username" label=msg("email") value=(auth.attemptedUsername!'') icon="mail" inputmode="email"
                    autocomplete="email" autofocus=true errorFields=['username']/>
            </div>
            <div class="bts-stack">
                <button class="bts-btn bts-btn-block" name="send" type="submit">${msg("btsResetSend")}</button>
                <a class="bts-btn bts-btn-text bts-btn-sm bts-center-self" href="${url.loginUrl}">${msg("btsBackToSignIn")}</a>
            </div>
        </form>
    </#if>
</@layout.registrationLayout>
