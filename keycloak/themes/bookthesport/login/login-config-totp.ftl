<#import "template.ftl" as layout>
<#import "bts-fields.ftl" as fields>
<@layout.registrationLayout displayMessage=!messagesPerField.existsError('totp','userLabel') hideWarnings=true; section>
    <#if section = "header">
        ${msg("btsTotpTitle")}
    <#elseif section = "subtitle">
        ${msg("btsTotpSubtitle")}
    <#elseif section = "form">
        <ol class="bts-steps">
            <li class="bts-step">
                <span class="bts-step-no" aria-hidden="true">1</span>
                <div class="bts-stack bts-stack-tight">
                    <p class="bts-text">${msg("btsTotpStep1")}</p>
                    <p class="bts-cap"><#list totp.supportedApplications as app>${msg(app)}<#sep>, </#list></p>
                </div>
            </li>
            <li class="bts-step">
                <span class="bts-step-no" aria-hidden="true">2</span>
                <div class="bts-stack">
                    <p class="bts-text">${msg("btsTotpStep2")}</p>
                    <img class="bts-qr" src="data:image/png;base64, ${totp.totpSecretQrCode}" alt="${msg("btsTotpQrAlt")}"/>
                    <div class="bts-stack bts-stack-tight">
                        <p class="bts-cap">${msg("btsTotpManual")}</p>
                        <code class="bts-secret" id="kc-totp-secret-key" data-testid="totp-secret">${totp.totpSecretEncoded}</code>
                        <p class="bts-cap">${msg("btsTotpManualDetails", totp.policy.getAlgorithmKey(), totp.policy.digits?c, totp.policy.period?c)}</p>
                    </div>
                </div>
            </li>
            <li class="bts-step">
                <span class="bts-step-no" aria-hidden="true">3</span>
                <p class="bts-text">${msg("btsTotpStep3")}</p>
            </li>
        </ol>

        <form id="kc-totp-settings-form" class="bts-form" action="${url.loginAction}" method="post" onsubmit="saveTOTPBtn.disabled = true; return true;">
            <div class="bts-stack">
                <@fields.input name="totp" label=msg("authenticatorCode") inputmode="numeric" autocomplete="one-time-code"
                    errorFields=['totp']/>
                <@fields.input name="userLabel" label=msg("loginTotpDeviceName")
                    hint=(totp.otpCredentials?size gte 1)?then('', msg("btsTotpDeviceHint")) errorFields=['userLabel']/>
                <input type="hidden" id="totpSecret" name="totpSecret" value="${totp.totpSecret}"/>
                <#if mode??><input type="hidden" id="mode" name="mode" value="${mode}"/></#if>
            </div>
            <div class="bts-stack">
                <button class="bts-btn bts-btn-block" id="saveTOTPBtn" type="submit">${msg("btsTotpSave")}</button>
                <#if isAppInitiatedAction??>
                    <button class="bts-btn bts-btn-secondary bts-btn-block" id="cancelTOTPBtn" name="cancel-aia" value="true" type="submit">${msg("doCancel")}</button>
                </#if>
            </div>
        </form>
    </#if>
</@layout.registrationLayout>
