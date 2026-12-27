package com.branaos.fullpen

import android.os.Bundle
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  private var web: WebView? = null
  private var seguindo = false

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  /**
   * Em alguns aparelhos (S Pen com o botão apertado) a WebView não entrega ao app os eventos de ponteiro
   * do toque. Aqui o evento original ainda chega: repassamos à página, como `fp-pen`, o que a caneta faz
   * com o botão apertado (ou qualquer evento que não seja um simples mover). O evento segue para a
   * WebView sem mudar.
   */
  override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
    try {
      if (ev.pointerCount > 0 && ev.getToolType(0) == MotionEvent.TOOL_TYPE_STYLUS) {
        val acao = ev.actionMasked
        // as ações próprias da Samsung (211 a 213) são da caneta com o botão apertado
        val botao = (ev.buttonState and MotionEvent.BUTTON_STYLUS_PRIMARY) != 0 || acao >= 200
        // o botão apertado ao encostar vale até levantar a caneta, mesmo que seja solto no meio do traço
        if (acao == MotionEvent.ACTION_DOWN) seguindo = botao
        if (botao || seguindo || acao != MotionEvent.ACTION_MOVE) repassar(ev, botao || seguindo)
        if (acao == MotionEvent.ACTION_UP || acao == MotionEvent.ACTION_CANCEL) seguindo = false
      }
    } catch (e: Exception) {
      // o repasse é só ajuda: nunca pode atrapalhar o toque
    }
    return super.dispatchTouchEvent(ev)
  }

  private fun repassar(ev: MotionEvent, botao: Boolean) {
    val w = web ?: achar(window.decorView)?.also { web = it } ?: return
    val js =
      "window.dispatchEvent(new CustomEvent('fp-pen',{detail:{a:" + ev.actionMasked +
        ",b:" + ev.buttonState +
        ",k:" + botao +
        ",x:" + ev.x +
        ",y:" + ev.y +
        ",p:" + ev.pressure + "}}))"
    w.evaluateJavascript(js, null)
  }

  private fun achar(v: View): WebView? {
    if (v is WebView) return v
    if (v is ViewGroup) {
      for (i in 0 until v.childCount) {
        val r = achar(v.getChildAt(i))
        if (r != null) return r
      }
    }
    return null
  }
}
