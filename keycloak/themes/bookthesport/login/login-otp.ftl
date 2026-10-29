<#import "template.ftl" as layout>
<#import "bts-fields.ftl" as fields>
<@layout.registrationLayout displayMessage=!messagesPerField.existsError('totp'); section>
    <#if section = "header">
        ${msg("btsOtpTitle")}
    <#elseif section = "subtitle">
        ${msg("btsOtpSubtitle")}
    <#elseif section = "form">
        <form id="kc-otp-login-form" class="bts-form bts-form-fill" onsubmit="login.disabled = true; return true;" action="${url.loginAction}" method="post">
            <div class="bts-stack">
                <#if otpLogin.userOtpCredentials?size gt 1>
                    <fieldset class="bts-stack bts-fieldset">
                        <legend class="bts-label">${msg("btsOtpDevice")}</legend>
                        <#list otpLogin.userOtpCredentials as otpCredential>
                            <label class="bts-option">
                                <input type="radio" class="bts-visually-hidden" name="selectedCredentialId" value="${otpCredential.id}" <#if otpCredential.id == otpLogin.selectedCredentialId>checked</#if>/>
                                <span class="bts-check" aria-hidden="true"><svg class="bts-icon"><use href="#i-check"/></svg></span>
                                <span class="bts-option-label">${otpCredential.userLabel}</span>
                            </label>
                        </#list>
                    </fieldset>
                </#if>
                <@fields.input name="otp" label=msg("loginOtpOneTime") icon="lock" inputmode="numeric" autocomplete="one-time-code"
                    autofocus=true errorFields=['totp']/>
            </div>
            <div class="bts-stack">
                <button class="bts-btn bts-btn-block" name="login" id="kc-login" type="submit">${msg("btsVerify")}</button>
            </div>
        </form>
    </#if>
</@layout.registrationLayout>
