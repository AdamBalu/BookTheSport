<#import "template.ftl" as layout>
<@layout.registrationLayout displayMessage=false; section>
    <#if section = "header">
        ${msg("btsErrorTitle")}
    <#elseif section = "form">
        <div class="bts-stack">
            <div class="bts-alert bts-alert-error" role="alert">
                <svg class="bts-icon" aria-hidden="true"><use href="#i-alert"/></svg>
                <p class="bts-cap">${kcSanitize(message.summary)?no_esc}</p>
            </div>
            <#if !skipLink?? && client?? && client.baseUrl?has_content>
                <a id="backToApplication" class="bts-btn bts-btn-secondary bts-btn-block" href="${client.baseUrl}">${msg("btsBackToApp")}</a>
            </#if>
        </div>
    </#if>
</@layout.registrationLayout>
