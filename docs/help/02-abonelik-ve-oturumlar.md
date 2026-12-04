# Abonelikler ve mevcut oturumlar

## API anahtarı gerekmez: kendi aboneliğin kullanılır

SelfDrive modellere kendisi bağlanmaz. Bilgisayarında kurulu ajan araçlarını çalıştırır; o araçlar da **senin giriş yaptığın
hesabı** kullanır:

| Araç | Nasıl bağlanır | Ne kullanılır |
|---|---|---|
| Claude Code | `claude` terminal arayüzü, kancalar (hooks) | Claude aboneliğin (Pro / Max) |
| Codex | `codex app-server` | ChatGPT aboneliğin |
| opencode ve diğerleri | Agent Client Protocol (ACP) | O aracın kendi ayarı |

Bu yüzden:

- Ayrı bir API faturası yoktur; kullanım aboneliğinin limitlerinden düşer.
- Soldaki **KULLANIM** bölümü Claude ve Codex'in 5 saatlik / haftalık kullanımını gösterir.
- Bir limit dolarsa proje duraklar ve limit sıfırlanınca kendiliğinden devam eder.
- Claude oturumunun bitmesine az kalınca uyarı çıkar. Terminalde `claude auth login` ile yenilersin.

## Mevcut oturumları içeri almak

SelfDrive'dan önce bir klasörde Claude ya da Codex ile çalıştıysan o konuşmaya devam edebilirsin:

1. Projeyi aç.
2. Ajan başlığındaki **saat simgesine** (Oturumlar) tıkla.
3. Listede o klasörde açılmış tüm konuşmalar görünür; SelfDrive dışında başlattıkların da.
4. **Bu oturumdan devam et** dediğinde ajan o konuşmayla yeniden başlar.

![Oturum seçici](img/sessions.png)

Ajan başlığındaki **kalem simgesi** (Yeni oturum) ise temiz bir konuşma başlatır.

Sıradaki: [İlk proje](03-ilk-proje.md)
