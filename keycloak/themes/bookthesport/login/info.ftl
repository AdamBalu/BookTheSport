<#import "template.ftl" as layout>
<@layout.registrationLayout displayMessage=false; section>
    <#if section = "header">
        <#if messageHeader??>${kcSanitize(msg("${messageHeader}"))?no_esc}<#else>${kcSanitize(message.summary)?no_esc}</#if>
    <#elseif section = "title">
        <#if messageHeader??>${msg("${messageHeader}")}<#else>${message.summary}</#if>
    <#elseif section = "form">
        <div class="bts-stack">
            <#if requiredActions??>
                <p class="bts-text bts-center"><#list requiredActions as reqActionItem>${kcSanitize(msg("requiredAction.${reqActionItem}"))?no_esc}<#sep>, </#list></p>
            <#elseif messageHeader??>
                <p class="bts-text bts-center">${kcSanitize(message.summary)?no_esc}</p>
            </#if>
            <#if !skipLink??>
                <#if pageRedirectUri?has_content>
                    <a class="bts-btn bts-btn-block" href="${pageRedirectUri}">${msg("btsBackToApp")}</a>
                <#elseif actionUri?has_content>
                    <a class="bts-btn bts-btn-block" href="${actionUri}">${msg("btsContinue")}</a>
                <#elseif (client.baseUrl)?has_content>
                    <a class="bts-btn bts-btn-block" href="${client.baseUrl}">${msg("btsBackToApp")}</a>
                </#if>
            </#if>
        </div>
    </#if>
</@layout.registrationLayout>
