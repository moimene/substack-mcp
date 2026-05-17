# Substack MCP Server

**Substack MCP Server** es un servidor local de **solo lectura** para consultar contenido autorizado de Substack mediante el protocolo MCP. El servidor está implementado en **Node.js/TypeScript**, usa el SDK oficial `@modelcontextprotocol/sdk` y expone herramientas por transporte **stdio**, que es el modo habitual para conectar servidores locales a clientes MCP compatibles.[^1] [^2]

> Este proyecto no implementa operaciones de escritura, publicación, comentario, reacción, modificación de perfil ni gestión de suscripciones. Su propósito es permitir consultas de lectura a endpoints de Substack cuando el usuario aporta una cookie de sesión válida y autorizada.

## Estado de implementación

El código se encuentra en `/home/ubuntu/substack-mcp/` y está organizado como un proyecto TypeScript compilable. La cookie no se almacena en el repositorio ni se imprime en logs; debe inyectarse como variable de entorno en el proceso del servidor.

| Área | Implementación |
|---|---|
| Transporte MCP | `stdio`, mediante `StdioServerTransport` del SDK oficial. |
| Autenticación | Envía la misma cookie como `substack.sid` y `connect.sid`, según lo solicitado. |
| Herramientas | Se registran seis herramientas: `list_subscriptions`, `get_reader_feed`, `search_publication_archive`, `get_post`, `get_post_comments` y `get_video_metadata`. |
| Seguridad operativa | Solo lectura, sin escritura ni mutaciones. No registra cookies. |
| Errores | Devuelve payloads JSON normalizados y detecta sesión expirada en HTTP `401` y `403`. |
| Rate limiting | Cola secuencial con intervalo mínimo configurable entre peticiones. |
| Pruebas | Incluye pruebas directas contra API y prueba MCP end-to-end por stdio. |

## Requisitos

Se recomienda **Node.js 20 o superior**. El proyecto fue validado en Node.js 22.13.0. Para instalar dependencias y compilar, use `npm`; aunque el sandbox también incluye `pnpm`, los scripts fueron verificados con `npm`.

```bash
cd /home/ubuntu/substack-mcp
npm install
npm run build
```

## Configuración de autenticación

El servidor lee la cookie desde variables de entorno. La forma preferida es usar `SUBSTACK_SESSION_TOKEN`; el servidor la enviará automáticamente como `substack.sid` y `connect.sid`.

```bash
export SUBSTACK_SESSION_TOKEN='pegue-aqui-su-cookie-substack.sid'
```

También puede usar variables separadas si lo necesita:

```bash
export SUBSTACK_SID='cookie-para-substack.sid'
export SUBSTACK_CONNECT_SID='cookie-para-connect.sid'
```

| Variable | Obligatoria | Uso |
|---|---:|---|
| `SUBSTACK_SESSION_TOKEN` | Sí, salvo que use las dos variables separadas | Valor único que se duplica como `substack.sid` y `connect.sid`. |
| `SUBSTACK_SID` | Alternativa | Valor enviado como `substack.sid`. |
| `SUBSTACK_CONNECT_SID` | Alternativa | Valor enviado como `connect.sid`. |
| `SUBSTACK_MIN_REQUEST_INTERVAL_MS` | No | Intervalo mínimo entre peticiones; por defecto, `600`. |
| `SUBSTACK_REQUEST_TIMEOUT_MS` | No | Timeout por petición; por defecto, `20000`. |
| `SUBSTACK_USER_AGENT` | No | User-Agent HTTP personalizado. |

## Ejecución local

Después de compilar, el servidor puede iniciarse manualmente así:

```bash
cd /home/ubuntu/substack-mcp
SUBSTACK_SESSION_TOKEN='pegue-aqui-su-cookie' npm start
```

Como el transporte es stdio, el proceso queda esperando mensajes MCP por entrada estándar. En uso normal no se ejecuta directamente desde una terminal interactiva, sino desde un cliente MCP.

## Configuración en un cliente MCP

En un cliente que acepte servidores MCP locales por JSON, use una configuración equivalente a la siguiente. Sustituya el valor de la cookie por una sesión válida y vigente.

```json
{
  "mcpServers": {
    "substack": {
      "command": "node",
      "args": ["/home/ubuntu/substack-mcp/dist/src/index.js"],
      "env": {
        "SUBSTACK_SESSION_TOKEN": "pegue-aqui-su-cookie-substack.sid"
      }
    }
  }
}
```

## Herramientas MCP expuestas

Cada herramienta devuelve una respuesta `content` de tipo texto con JSON formateado. Los errores también se devuelven como JSON seguro, con campos como `ok`, `error.code`, `error.message`, `status` y `endpoint`, sin exponer la cookie.

| Herramienta | Entradas principales | Descripción |
|---|---|---|
| `list_subscriptions` | `limit` | Lista publicaciones suscritas. Intenta endpoints internos de suscripciones y, si fuera necesario, deduce publicaciones desde el feed reciente. |
| `get_reader_feed` | `limit`, `offset` | Obtiene posts recientes del feed autenticado mediante `https://substack.com/api/v1/reader/posts`. |
| `search_publication_archive` | `publication_url`, `query`, `limit` | Busca en el archivo de una publicación mediante `/api/v1/archive`. |
| `get_post` | `slug_or_url`, `publication_url` opcional | Recupera un post por slug o URL completa y clasifica si el cuerpo parece completo, truncado o inaccesible. |
| `get_post_comments` | `publication_url`, `post_id`, `limit` | Recupera comentarios de un post mediante `/api/v1/post/{postId}/comments`. |
| `get_video_metadata` | `slug_or_url` o `post_id`; `publication_url` cuando haga falta | Extrae campos de video, IDs Mux, duración y campos de transcript/captions cuando existan. |

### Ejemplos conceptuales de entrada

Para leer el feed reciente:

```json
{
  "limit": 10,
  "offset": 0
}
```

Para buscar en una publicación:

```json
{
  "publication_url": "https://natesnewsletter.substack.com",
  "query": "AI",
  "limit": 5
}
```

Para obtener un post por URL completa:

```json
{
  "slug_or_url": "https://natesnewsletter.substack.com/p/ai-change-leadership-9-principles"
}
```

Para obtener un post por slug:

```json
{
  "publication_url": "https://natesnewsletter.substack.com",
  "slug_or_url": "ai-change-leadership-9-principles"
}
```

## Pruebas incluidas

El proyecto incluye dos pruebas. La primera valida llamadas directas a los servicios de Substack; la segunda arranca el servidor por stdio, lista herramientas MCP y ejecuta `get_reader_feed` mediante un cliente MCP local.

```bash
cd /home/ubuntu/substack-mcp
npm run build
SUBSTACK_SESSION_TOKEN='pegue-aqui-su-cookie' npm run smoke:test:dist
SUBSTACK_SESSION_TOKEN='pegue-aqui-su-cookie' npm run mcp:smoke
```

Las pruebas ya fueron ejecutadas con la cookie proporcionada durante la construcción. El resumen fue el siguiente:

| Prueba | Resultado observado |
|---|---|
| Compilación TypeScript | Correcta con `npm run build`. |
| `get_reader_feed` | Correcta; devolvió `count: 2` en prueba directa y `count: 1` vía MCP stdio. |
| `list_subscriptions` | Correcta; endpoint de suscripciones disponible y devolvió `count: 198`. |
| `search_publication_archive` | Correcta; búsqueda en `natesnewsletter.substack.com` devolvió `count: 2`. |
| `get_post` | Correcta; recuperó el post de prueba y detectó contenido `likely_truncated`. |
| `get_post_comments` | Correcta; endpoint respondió correctamente, con `count: 0` en el post probado. |
| `get_video_metadata` | Correcta; detectó video, ID Mux y campos de transcript/captions. |
| Registro MCP | Correcto; se listaron exactamente las seis herramientas solicitadas. |

## Estructura del proyecto

```text
/home/ubuntu/substack-mcp/
├── package.json
├── tsconfig.json
├── README.md
├── scripts/
│   ├── smoke-test.ts
│   └── mcp-smoke-test.ts
└── src/
    ├── config.ts
    ├── errors.ts
    ├── httpClient.ts
    ├── index.ts
    ├── rateLimiter.ts
    ├── substackService.ts
    └── utils.ts
```

## Notas de diseño y seguridad

El servidor trata la cookie como un secreto de runtime. No debe guardarse en control de versiones, en archivos compartidos ni en configuraciones sincronizadas sin cifrado. Si Substack responde con `401` o `403`, el servidor devuelve un error con código `SUBSTACK_SESSION_EXPIRED`, lo que normalmente indica que la cookie expiró, fue revocada o no tiene autorización para el recurso consultado.

La detección de contenido truncado es heurística. El servidor inspecciona campos como `body_html`, `truncated_body_text`, `audience`, `post_preview_limit`, `wordcount` y señales textuales de paywall. Esta clasificación ayuda a distinguir contenido completo de previews, pero no sustituye las reglas internas de autorización de Substack.

Algunos dominios personalizados de Substack pueden no exponer de forma consistente los mismos endpoints que los subdominios `*.substack.com`. En esos casos, pruebe con la URL canónica de Substack o proporcione explícitamente `publication_url` con el dominio que responda a `/api/v1/posts/{slug}`.

## Referencias

[^1]: [Model Context Protocol — Introduction](https://modelcontextprotocol.io/docs/getting-started/intro).
[^2]: [GitHub — modelcontextprotocol/typescript-sdk](https://github.com/modelcontextprotocol/typescript-sdk).
