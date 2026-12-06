import { Button } from "@opencode/ui/button"
import { BotAvatar } from "@opencode/ui/bot-avatar"
import { useDialog } from "@opencode/ui/context/dialog"
import { Loader } from "@opencode/ui/loader"
import { Navigate } from "@solidjs/router"
import { Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import { sessionHref } from "@/shell/routes/session"
import { useBotSource } from "./source"
import { BotWizard } from "./wizard"

/**
 * The launch route. With bots present it lands on the primary bot's conversation;
 * without any, it is the first-run screen that creates Chief or opens the wizard.
 * Sessions are never listed here.
 */
export function BotLanding() {
  const language = useLanguage()
  const source = useBotSource()
  const dialog = useDialog()
  const [state, setState] = createStore({ busy: false, error: false })

  const openWizard = () => {
    const target = source.targets()[0]

    if (!target) return
    void dialog.show(() => (
      <BotWizard
        target={target}
        onCreated={() => source.refresh(target.server)}
      />
    ))
  }

  const createChief = async () => {
    const target = source.targets()[0]

    if (!target || state.busy) return
    setState("busy", true)
    setState("error", false)

    try {
      await target.ctx.sdk.api.experimental.bot.create({
        name: language.t("bot.wizard.template.chief"),
        description: language.t("bot.template.description.chief"),
        persona: language.t("bot.template.persona.chief"),
        primary: true,
      })
      source.refresh(target.server)
    } catch {
      setState("error", true)
    } finally {
      setState("busy", false)
    }
  }

  return (
    <Show
      when={source.primary()}
      fallback={
        <div class="mx-[var(--shell-inline-inset,8px)] mb-[var(--shell-bottom-inset,8px)] mt-[var(--shell-top-inset,8px)] flex min-h-0 flex-1 flex-col self-stretch overflow-hidden rounded-[10px] bg-v2-background-bg-base shadow-[var(--v2-elevation-raised)]">
          <div class="mx-auto flex w-full max-w-[440px] flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
            <Show
              when={source.loading() || source.targets().length === 0}
              fallback={
                <>
                  <BotAvatar botID="bot_chief_preview" class="size-16" />
                  <div class="flex flex-col items-center gap-1 text-[13px] leading-5 tracking-[-0.04px]">
                    <h1 class="text-[15px] font-[530] text-v2-text-text-base">{language.t("bot.empty.title")}</h1>
                    <p class="font-[440] text-v2-text-text-muted">{language.t("bot.empty.description")}</p>
                    <Show when={state.error}>
                      <p class="font-[440] text-v2-text-text-base">{language.t("bot.error.create")}</p>
                    </Show>
                  </div>
                  <div class="flex items-center gap-2">
                    <Button variant="neutral" size="small" disabled={state.busy} onClick={() => void createChief()}>
                      <Show when={state.busy} fallback={language.t("bot.landing.createChief")}>
                        <Loader class="size-3" />
                        {language.t("bot.action.creating")}
                      </Show>
                    </Button>
                    <Button variant="ghost" size="small" disabled={state.busy} onClick={openWizard}>
                      {language.t("bot.newBot")}
                    </Button>
                  </div>
                </>
              }
            >
              <Loader />
              <span class="text-[13px] font-[440] leading-5 text-v2-text-text-muted">
                {language.t(source.targets().length === 0 ? "bot.connecting" : "bot.loading")}
              </span>
            </Show>
          </div>
        </div>
      }
    >
      {(entry) => <Navigate href={sessionHref(entry().server, entry().bot.sessionID)} />}
    </Show>
  )
}
