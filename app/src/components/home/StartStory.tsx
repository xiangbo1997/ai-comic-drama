"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { readIdea, saveIdea, startWith } from "@/lib/home-idea";

/**
 * 首页公开可见，只放作者同意公开的画面。图片放进 public/home 后，在这里补上 image 即可，
 * 没有图片的题材显示故事开头。
 */
const samples: { image?: string; label: string; idea: string }[] = [
  {
    image: "/home/office.webp",
    label: "职场",
    idea: "她来递辞职信，总经理却推过来一份三年前的旧合同，上面签着她父亲的名字。",
  },
  {
    image: "/home/period.webp",
    label: "古装",
    idea: "师父要把掌门之位传给她，条件是她当众认下一桩没做过的错事。",
  },
  {
    image: "/home/night.webp",
    label: "情感",
    idea: "深夜，她接到一通电话，对方说出了旧照片背面只有她知道的那句话。",
  },
  {
    image: "/home/shop.webp",
    label: "都市",
    idea: "直播卖衣服时，她认出镜头外的顾客，就是当年不告而别的弟弟。",
  },
];

const pictured = samples.every((s) => s.image);

export function StartStory({
  userId,
  modelReady,
  withSamples,
  quiet,
}: {
  userId?: string;
  modelReady?: boolean;
  withSamples?: boolean;
  /** 旁边已有“接着做”时，新建不抢主按钮。 */
  quiet?: boolean;
}) {
  const router = useRouter();
  const input = useRef<HTMLTextAreaElement>(null);
  const [idea, setIdea] = useState("");
  const [ready, setReady] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    // 会话存储只在浏览器里有，水合后再恢复，避免首屏内容不一致。
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIdea((typed) => typed || readIdea());
    setReady(true);
  }, []);

  function change(text: string) {
    setIdea(text);
    saveIdea(text);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const text = idea.trim();
    if (!userId) {
      setLeaving(true);
      router.push("/login?mode=register&callbackUrl=%2F");
      return;
    }
    if (!modelReady) {
      setLeaving(true);
      router.push("/settings/ai-models");
      return;
    }
    if (!text) {
      input.current?.focus();
      return;
    }
    setLeaving(true);
    const thread = "new-" + crypto.randomUUID();
    // 存不下时留在首页，内容还在输入框里，不打开一个空会话。
    if (!startWith(thread, text)) {
      setLeaving(false);
      setError("浏览器禁止保存内容，请复制这段话，到 Agent 创作里发送。");
      return;
    }
    router.push("/creation-agent?project=" + thread);
  }

  const needsModel = !!userId && !modelReady;
  const form = (
    <form onSubmit={submit} className="space-y-3">
      <label htmlFor="story-idea" className="sr-only">
        故事想法
      </label>
      <textarea
        id="story-idea"
        ref={input}
        value={idea}
        onChange={(event) => change(event.target.value)}
        rows={withSamples ? 4 : 5}
        maxLength={6000}
        placeholder="写一句故事，或者直接粘贴剧本。例如：女儿回老家卖房，发现母亲每天还在等一个不会来的人。"
        className="border-border bg-card placeholder:text-muted-foreground focus-visible:outline-primary block w-full resize-none rounded-xl border p-4 text-base leading-7 focus-visible:outline-2"
      />
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <button
          type="submit"
          disabled={!ready || leaving}
          aria-busy={leaving}
          className={`min-h-11 rounded-lg px-6 font-semibold disabled:opacity-60 ${quiet ? "bg-secondary hover:bg-secondary/80" : "bg-primary text-primary-foreground hover:bg-primary/90"}`}
        >
          {leaving ? "正在打开…" : needsModel ? "先接入文字模型" : "开始创作"}
        </button>
        <Link
          href="/storyboards"
          className="text-muted-foreground hover:text-foreground inline-flex min-h-11 items-center text-sm underline underline-offset-4"
        >
          已有剧本文件，上传拆分镜
        </Link>
      </div>
      <p className="text-muted-foreground text-sm">
        {!userId
          ? "写的内容会保留到登录后。开始前需要接入你自己的文字模型密钥，注册后可以设置。"
          : needsModel
            ? "创作 Agent 用你自己的文字模型写剧本。接好后回到这里，写的内容还在。"
            : "先和你商量故事方案，不会直接出图或拍摄。"}
      </p>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </form>
  );
  if (!withSamples) return form;
  return (
    <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-14">
      <div className="space-y-6">
        <h1 className="text-4xl leading-tight font-bold text-balance sm:text-5xl">
          说一个故事，
          <br />
          做成一集漫剧
        </h1>
        <p className="text-muted-foreground max-w-lg leading-7">
          创作 Agent
          帮你写剧本、拆分镜、画人物和场景，再拍成片。每一步先给你看，花积分前先问你。
        </p>
        {form}
      </div>
      <section aria-label="题材样例" className="space-y-3">
        <div
          className={`grid gap-2 sm:gap-3 ${pictured ? "grid-cols-4" : "sm:grid-cols-2"}`}
        >
          {samples.map(({ image, label, idea: text }) => (
            <button
              key={label}
              type="button"
              disabled={!ready}
              onClick={() => {
                // 只替换样例自己填的内容，作者写的不动。
                if (!idea.trim() || samples.some((s) => s.idea === idea))
                  change(text);
                input.current?.focus();
              }}
              aria-pressed={idea === text}
              className={`border-border aria-pressed:border-primary hover:border-primary/60 focus-visible:outline-primary overflow-hidden rounded-xl border text-left focus-visible:outline-2 ${pictured ? "lg:first:translate-y-6 lg:nth-3:translate-y-6" : ""}`}
            >
              {pictured && image ? (
                <>
                  <Image
                    src={image}
                    alt={label + "题材的画面"}
                    width={480}
                    height={854}
                    sizes="(min-width: 1024px) 160px, 25vw"
                    priority
                    className="aspect-[9/16] w-full object-cover"
                  />
                  <span className="bg-card block py-2 text-center text-sm">
                    {label}
                  </span>
                </>
              ) : (
                <span className="bg-card block h-full space-y-1 p-4">
                  <span className="text-primary block text-sm font-medium">
                    {label}
                  </span>
                  <span className="block text-sm leading-6">{text}</span>
                </span>
              )}
            </button>
          ))}
        </div>
        <p
          className={`text-muted-foreground text-sm ${pictured ? "lg:pt-6" : ""}`}
        >
          {pictured
            ? "平台生成的镜头画面。点一张，用这个题材开头。"
            : "没想好写什么，点一个题材开头。"}
        </p>
      </section>
    </div>
  );
}
