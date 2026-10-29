<#import "template.ftl" as layout>
<#import "bts-fields.ftl" as fields>
<@layout.registrationLayout displayMessage=messagesPerField.exists('global') header="plain" backUrl=url.loginUrl; section>
    <#if section = "header">
        ${msg("btsCreateAccount")}
    <#elseif section = "subtitle">
        ${msg("btsOneAccount")}
    <#elseif section = "form">
        <form id="kc-register-form" class="bts-form" action="${url.registrationAction}" method="post"
              onsubmit="this['password-confirm'].value = this.password.value; this.register.disabled = true; return true;">
            <div class="bts-stack">
                <div class="bts-grid2">
                    <@fields.input name="firstName" label=msg("firstName") value=(profile.attributesByName.firstName.value)!''
                        autocomplete="given-name" autofocus=true errorFields=['firstName']/>
                    <@fields.input name="lastName" label=msg("lastName") value=(profile.attributesByName.lastName.value)!''
                        autocomplete="family-name" errorFields=['lastName']/>
                </div>
                <@fields.input name="email" label=msg("email") value=(profile.attributesByName.email.value)!'' inputmode="email"
                    autocomplete="email" errorFields=['email','username']/>
                <@fields.input name="password" label=msg("password") type="password" autocomplete="new-password"
                    hint=msg("btsPasswordHint") errorFields=['password','password-confirm']/>
                <#-- The design has one password field; Keycloak's registration form still validates the confirmation. -->
                <input type="hidden" name="password-confirm" value=""/>
                <#if (profile.attributesByName.locale)?? && locale.currentLanguageTag?has_content>
                    <input type="hidden" name="locale" value="${locale.currentLanguageTag}"/>
                </#if>
            </div>
            <div class="bts-stack">
                <button class="bts-btn bts-btn-block" name="register" type="submit">${msg("btsCreateAccount")}</button>
                <p class="bts-cap bts-center">${msg("btsVerificationFollows")}</p>
            </div>
        </form>
    </#if>
</@layout.registrationLayout>
