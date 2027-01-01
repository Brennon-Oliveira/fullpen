package com.branaos.fullpen

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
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
    abrirPedido(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    abrirPedido(intent)
  }

  /**
   * "Abrir com" num arquivo .fullpen: o sistema entrega um `content://` que o Rust não lê, então o
   * conteúdo é copiado para `cache/abrir/` (primeiro com `.part`, e só renomeado quando termina) e a
   * página é avisada com `fp-abrir`; ela pede a fila ao Rust (`take_open_paths`), que a recolhe dali.
   * Numa abertura a frio a página ainda não existe: ao subir ela mesma pede a fila.
   */
  private fun abrirPedido(i: Intent?) {
    val uri = i?.data ?: return
    if (i.action != Intent.ACTION_VIEW) return
    Thread {
      try {
        val pasta = java.io.File(cacheDir, "abrir").also { it.mkdirs() }
        val nome = "${System.currentTimeMillis()}-${nomeSeguro(uri)}.fullpen"
        val parcial = java.io.File(pasta, "$nome.part")
        var total = 0L
        contentResolver.openInputStream(uri)?.use { entrada ->
          parcial.outputStream().use { saida ->
            val buf = ByteArray(64 * 1024)
            while (true) {
              val n = entrada.read(buf)
              if (n < 0) break
              total += n
              // o Rust recusa pacote acima de 2 GB; o cache do celular não guarda isso
              if (total > LIMITE) throw java.io.IOException("arquivo grande demais")
              saida.write(buf, 0, n)
            }
          }
        } ?: return@Thread
        if (!parcial.renameTo(java.io.File(pasta, nome))) parcial.delete()
        runOnUiThread { avisarPagina("window.dispatchEvent(new Event('fp-abrir'))") }
      } catch (e: Exception) {
        // arquivo que não abriu: nada a fazer aqui, o app segue como estava
        java.io.File(cacheDir, "abrir").listFiles { f -> f.name.endsWith(".part") }?.forEach { it.delete() }
      }
    }.start()
  }

  /** O nome do arquivo sem a extensão e só com letras, números e hífen: vira parte do nome da cópia. */
  private fun nomeSeguro(uri: Uri): String {
    var nome: String? = null
    try {
      contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) nome = it.getString(0)
      }
    } catch (e: Exception) {
      // sem nome, vale o do endereço
    }
    val base = (nome ?: uri.lastPathSegment ?: "caderno").substringBeforeLast('.')
    return base.replace(Regex("[^A-Za-z0-9-]+"), "-").trim('-').take(40).ifEmpty { "caderno" }
  }

  companion object {
    private const val LIMITE = 512L * 1024 * 1024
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

  private fun avisarPagina(js: String) {
    val w = web ?: achar(window.decorView)?.also { web = it } ?: return
    w.evaluateJavascript(js, null)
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
