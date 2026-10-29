<#-- One labelled input in the base design. errorFields (one or two messagesPerField keys) put their first error under
     this input; markedBy marks the input invalid for an error that is shown under another input, describedBy names
     that error's id. -->
<#macro input name label type="text" id=name value="" icon="" autocomplete="off" inputmode="" hint="" errorFields=[] markedBy=[] describedBy="" autofocus=false>
    <#assign e1 = errorFields[0]!"">
    <#assign e2 = errorFields[1]!e1>
    <#assign m1 = markedBy[0]!"">
    <#assign m2 = markedBy[1]!m1>
    <#assign showError = e1?has_content && messagesPerField.existsError(e1, e2)>
    <#assign invalid = showError || (m1?has_content && messagesPerField.existsError(m1, m2))>
    <div class="bts-field">
        <label for="${id}" class="bts-label">${label}</label>
        <div class="bts-input-wrap">
            <#if icon?has_content><svg class="bts-icon" aria-hidden="true"><use href="#i-${icon}"/></svg></#if>
            <input id="${id}" name="${name}" type="${type}" value="${value}" dir="ltr"
                   class="bts-input<#if icon?has_content> bts-with-icon</#if>"
                   autocomplete="${autocomplete}"<#if inputmode?has_content> inputmode="${inputmode}"</#if><#if autofocus> autofocus</#if><#if invalid> aria-invalid="true"</#if><#if showError> aria-describedby="input-error-${id}"<#elseif invalid && describedBy?has_content> aria-describedby="${describedBy}"<#elseif hint?has_content> aria-describedby="hint-${id}"</#if>/>
        </div>
        <#if showError>
            <span id="input-error-${id}" class="bts-error" aria-live="polite">${kcSanitize(messagesPerField.getFirstError(e1, e2))?no_esc}</span>
        <#elseif hint?has_content>
            <span id="hint-${id}" class="bts-cap">${hint}</span>
        </#if>
    </div>
</#macro>
