<#import "template.ftl" as layout>
<#import "bts-fields.ftl" as fields>
<@layout.registrationLayout displayMessage=!messagesPerField.existsError('username','password') displayInfo=true backUrl=(client.baseUrl)!''; section>
    <#if section = "header">
        ${msg("btsSignInTitle")}
    <#elseif section = "form">
        <form id="kc-form-login" class="bts-form bts-form-fill" onsubmit="login.disabled = true; return true;" action="${url.loginAction}" method="post">
            <div class="bts-stack">
                <#if !usernameHidden??>
                    <@fields.input name="username" label=msg("email") value=(login.username!'') icon="mail" inputmode="email"
                        autocomplete="username" autofocus=true markedBy=['username','password'] describedBy="input-error-password"/>
                <#else>
                    <div class="bts-field">
                        <span class="bts-label">${msg("email")}</span>
                        <div class="bts-account">
                            <span class="bts-account-name">${auth.attemptedUsername}</span>
                            <a class="bts-link" href="${url.loginRestartFlowUrl}">${msg("btsChangeAccount")}</a>
                        </div>
                    </div>
                </#if>
                <@fields.input name="password" label=msg("password") type="password" icon="lock" autocomplete="current-password"
                    errorFields=['username','password']/>
                <#if realm.resetPasswordAllowed>
                    <a class="bts-btn bts-btn-text bts-btn-sm bts-end" href="${url.loginResetCredentialsUrl}">${msg("btsForgotPassword")}</a>
                </#if>
            </div>
            <div class="bts-stack">
                <input type="hidden" id="id-hidden-input" name="credentialId" <#if auth.selectedCredential?has_content>value="${auth.selectedCredential}"</#if>/>
                <button class="bts-btn bts-btn-block" name="login" id="kc-login" type="submit">${msg("doLogIn")}</button>
                <#if realm.password && realm.registrationAllowed && !registrationDisabled??>
                    <p class="bts-cap bts-center">${msg("btsNoAccount")} <a class="bts-link" href="${url.registrationUrl}">${msg("btsCreateAccount")}</a></p>
                </#if>
            </div>
        </form>
    <#elseif section = "info">
        <p class="bts-cap bts-center">${msg("btsBrowseWithoutAccount")}</p>
    </#if>
</@layout.registrationLayout>
