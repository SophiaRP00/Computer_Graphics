"use strict";

import { generateMipmap, numMipLevels } from "./genmipmap.js";

window.onload = function() {
    main();
}

async function main()
{
    // Check WebGPU
    if (!navigator.gpu) {
        console.error("WebGPU is not supported by this browser.");
        return;
    }

    const gpu = navigator.gpu;
    const adapter = await gpu.requestAdapter();
    const device = await adapter.requestDevice();

    // Canvas
    const canvas = document.getElementById('s224222');
    const context = canvas.getContext('webgpu');

    const canvasFormat =
        navigator.gpu.getPreferredCanvasFormat();

    context.configure({
        device: device,
        format: canvasFormat
    });

    // Load shader
    const shaderCode =
        await fetch("w10_p4.wgsl?v=" + Date.now(),{
            cache: "no-store"
        })
            .then(response => response.text());
        console.log("Shader loaded: ");
        console.log(shaderCode);

    const shaderModule =
        device.createShaderModule({
            code: shaderCode
        });

    // Buttons
    const orbitButton = document.getElementById("orbiting");
    const dollyButton = document.getElementById("dollying");
    const panningButton = document.getElementById("panning");
    const spinButton = document.getElementById("spinning");

    // Load Cube Map - Code from slides
    var cubemap = [
        'cubemap/brightday2_posx.png',
        'cubemap/brightday2_negx.png',
        'cubemap/brightday2_posy.png',
        'cubemap/brightday2_negy.png',
        'cubemap/brightday2_posz.png',
        'cubemap/brightday2_negz.png'
];

    let images = [];
    for(let i = 0; i < cubemap.length; ++i) {
        const response = await fetch(cubemap[i]);
        const blob = await response.blob();
        images.push(await createImageBitmap(blob, { colorSpaceConversion: 'none'}));
    }

    // Camera & Interaction Modes
    const camera = {
    radius: 3.0,
    target: [0, 0, 0]
    };

    let cameraRotation = new Quaternion();
    let interactionMode = "orbit";
    let isDragging = false;

    let spinRotation = new Quaternion();
    let lastMouseMoveTime = 0;
  

    let previousTrackball = null;
    let previousMousePosition = null;
    canvas.style.touchAction = "none";

    // More Button Code (Event Listeners)
    orbitButton.addEventListener("click", () => {
        interactionMode = "orbit";
        spinRotation = new Quaternion();
        lastMouseMoveTime = 0;
    });

    dollyButton.addEventListener("click", () => {
        interactionMode = "dolly";
        spinRotation = new Quaternion();
        lastMouseMoveTime = 0;
    });

    panningButton.addEventListener("click", () => {
        interactionMode = "pan";
        spinRotation = new Quaternion();
        lastMouseMoveTime = 0;
    });

  spinButton.addEventListener("click", () => {
    interactionMode = "spin";
    spinRotation = new Quaternion();
    lastMouseMoveTime = 0;
  });

function getTrackballVector(event) {
    const rect = canvas.getBoundingClientRect();
    const size = Math.min(rect.width, rect.height);

    let x = (2 * (event.clientX - rect.left) - rect.width) / size;
    let y = (rect.height - 2 * (event.clientY - rect.top)) / size;

    x = Math.max(-1, Math.min(1, x));
    y = Math.max(-1, Math.min(1, y));

    const d = Math.sqrt(x * x + y * y);

    let z;
    if (d < Math.SQRT1_2) {
        z = Math.sqrt(1 - d * d);
    } else {
        z = 0.5 / d;
    }

    return normalise([x, y, z]);
}

    // MOUSE PRESSED
    canvas.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        isDragging = true;

        previousMousePosition = [event.clientX, event.clientY];

        if (interactionMode === "orbit" || interactionMode === "spin") {
            previousTrackball = getTrackballVector(event);
        }

        if (interactionMode === "spin") {
            spinRotation = new Quaternion();
            lastMouseMoveTime = 0;
        }

        canvas.setPointerCapture(event.pointerId);
    });

    // NORMALISE CAMERA ROTATION
    function normaliseCameraRotation() {
        const qLength =
            Math.sqrt(cameraRotation.sqr_norm());

        if (qLength > 0) {
            cameraRotation.multiplyScalar(1 / qLength);
        }
    }

    // MOUSE MOVED
    canvas.addEventListener("pointermove", (event) => {
        if (!isDragging || !previousMousePosition) return;

        const dx = event.clientX - previousMousePosition[0];
        const dy = event.clientY - previousMousePosition[1];

        // ORBITING AND SPINNING
        if (interactionMode === "orbit" || interactionMode === "spin") {
            const currentTrackball = getTrackballVector(event);
            const deltaRotation = new Quaternion();

            deltaRotation.make_rot_vec2vec(
                currentTrackball,
                previousTrackball
            );

            cameraRotation = new Quaternion(deltaRotation).multiply(cameraRotation);

            normaliseCameraRotation();

            if (interactionMode === "spin") {
                spinRotation = new Quaternion(deltaRotation);
                lastMouseMoveTime = performance.now();
            }

            previousTrackball = currentTrackball;
        }

        // DOLLYING
        else if (interactionMode === "dolly") {
            camera.radius += dy * 0.01;
            camera.radius = Math.max(0.2, Math.min(50, camera.radius));
        }

        // PANNING
        else if (interactionMode === "pan") {
            const right = cameraRotation.apply([1, 0, 0]);
            const up = cameraRotation.apply([0, 1, 0]);

            const sensitivity =
                (2 * camera.radius * Math.tan(Math.PI / 8))
                / canvas.height;

            for (let i = 0; i < 3; i++) {
                camera.target[i] +=
                    -dx * sensitivity * right[i]
                    + dy * sensitivity * up[i];
            }
        }

        previousMousePosition = [event.clientX, event.clientY];
    });
    
    // MOUSE RELEASED
    function stopDragging() {
        isDragging = false;
        previousTrackball = null;
        previousMousePosition = null;
    }

    canvas.addEventListener("pointerup", stopDragging);
    canvas.addEventListener("pointercancel", stopDragging);
    canvas.addEventListener("lostpointercapture", stopDragging);
    
    // SPHERE
    const M_SQRT2 = Math.sqrt(2.0);
    const M_SQRT6 = Math.sqrt(6.0);
    let M = 7;
    let positions;
    let indices;
    let positionBuffer;
    let indexBuffer;

    const options = {
        mipmap: false,
        flipY: false,
    }; 

    // Creating texture with MIPMAPS
    var myTexture = device.createTexture({
        dimension: "2d",
        size: [images[0].width, images[0].height, images.length],
        format: "rgba8unorm",
        mipLevelCount: options.mipmap ? numMipLevels(images[0].width, images[0].height): 1,
        usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT
    });

    for(let i = 0; i < cubemap.length; ++i)
        device.queue.copyExternalImageToTexture(
            { source: images[i], flipY: options.flipY },
            { texture: myTexture, origin: [0, 0, i] },
            { width: images[i].width, height: images[i].height}
            );
    if(options.mipmap)
        generateMipmap(device, myTexture);

    const mySampler = device.createSampler({
        addressModeU: "clamp-to-edge",
        addressModeV: "clamp-to-edge",
        addressModeW: "clamp-to-edge",
        magFilter: "linear",
        minFilter: "linear",
        mipmapFilter: "linear",
    });

    // Creating a function to update the sphere, depending on M
    function updateSphere()
    {
    // Create original tetrahedron
    positions = [
        [0.0, 0.0, 1.0],
        [0.0, 2.0 * M_SQRT2 / 3.0, -1.0 / 3.0],
        [-M_SQRT6 / 3.0, -M_SQRT2 / 3.0, -1.0 / 3.0],
        [M_SQRT6 / 3.0, -M_SQRT2 / 3.0, -1.0 / 3.0],
    ];

    indices = new Uint32Array([
        0, 1, 2,
        0, 3, 1,
        1, 3, 2,
        0, 2, 3
    ]);

    // Subdivide
    for (let i = 0; i < M; ++i) {
        indices = subdivide_sphere(
            positions,
            indices
        );
    }
        
    //Buffers
    const vertexData = flatten(positions);

    if (positionBuffer) {
        positionBuffer.destroy();
    }

    if (indexBuffer) {
        indexBuffer.destroy();
    }

    // Create new vertex buffer
    positionBuffer = device.createBuffer({
        size: vertexData.byteLength,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST
    });

    device.queue.writeBuffer(
        positionBuffer,
        0,
        vertexData
    );

    // Create new index buffer
    indexBuffer = device.createBuffer({
        size: indices.byteLength,
        usage:
            GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST
    });

    device.queue.writeBuffer(
        indexBuffer,
        0,
        indices
    );
}

    // UNIFORM BUFFER
    const uniformBuffer = device.createBuffer({
        size: 64,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });

    // BIND GROUP LAYOUT
    const bindGroupLayout = device.createBindGroupLayout({
        entries: [
            {
                binding: 0,
                visibility: GPUShaderStage.VERTEX,
                buffer: {
                    type: "uniform"
                }
            },
            {
                binding: 1,
                visibility: GPUShaderStage.FRAGMENT,
                texture: {
                    sampleType: "float",
                    viewDimension: "cube"
                }
            },
            {
                binding: 2,
                visibility: GPUShaderStage.FRAGMENT,
                sampler: {type: "filtering"}
            }
        ]
    });

    // BIND GROUP
    const uniformBindGroup = device.createBindGroup({
        layout: bindGroupLayout,
        entries: [
            {
                binding: 0,
                resource: {
                    buffer: uniformBuffer
                }
            },
            {
                binding: 1,
                resource: myTexture.createView({
                    dimension: "cube",
                    baseArrayLayer: 0,
                    arrayLayerCount: 6,
                    baseMipLevel: 0,
                    mipLevelCount: myTexture.mipLevelCount
                })
            },
            {
                binding: 2,
                resource: mySampler
            }
        ]
    });

        // Depth Texture
        const depthTexture = device.createTexture({
            size: { width: canvas.width, height: canvas.height},
            format: 'depth24plus',
            usage: GPUTextureUsage.RENDER_ATTACHMENT,
        });

    // RENDER PIPELINE
    const pipeline =
        device.createRenderPipeline({
            layout:
                device.createPipelineLayout({
                    bindGroupLayouts: [bindGroupLayout]
                }),

            vertex: {
                module:
                    shaderModule,
                entryPoint: "vs_main",
                buffers: [{
                    arrayStride:
                        6 * 4,

                    attributes: [
                    {
                        shaderLocation: 0,
                        offset: 0,
                        format: "float32x3"
                    },
                    {
                    shaderLocation: 1,
                    offset: 3*4,
                    format: "float32x3"
                    }
                ]
            }],
        },

            fragment: {
                module: shaderModule,
                entryPoint: "fs_main",
                targets: [{
                    format: canvasFormat
                }]
            },

            primitive: {
                topology: "triangle-list",
                frontFace: "ccw",
                cullMode: "none"
            },

            depthStencil: {
                depthWriteEnabled: true,
                depthCompare: 'less',
                format: 'depth24plus'
            },
        });

    // CAMERA Variables
    const aspect =
        canvas.width / canvas.height;

    // 45 degree vertical field of view
    const projection =
        pinhole(
            45,
            aspect,
            0.1,
            100
        );

    // DRAW  FUNCTION
    function drawSphere(
        renderpass,
        model,
        uniformBuffer,
        bindGroup,
        view)
    {
        const modelView =
            multiply(
                view,
                model
            );

        const matrix =
            multiply(
                projection,
                modelView
            );

        device.queue.writeBuffer(
            uniformBuffer,
            0,
            matrix
        );

        renderpass.setBindGroup(
            0,
            bindGroup
        );

        // Draw cube
        renderpass.drawIndexed(
            indices.length,
            1,
            0,
            0,
            0,
        );
    }

    // RENDER FUNCTION
    function render(timestamp)
    {
      // SPINNING 
      if (interactionMode === "spin" && !isDragging) {
          if (performance.now() - lastMouseMoveTime > 2000) {
              spinRotation = new Quaternion();
  
          } else {
              cameraRotation = new Quaternion(spinRotation).multiply(cameraRotation);
              normaliseCameraRotation();
          }
      }
  
          const eyeOffset = cameraRotation.apply([0, 0, camera.radius]);
          const eye = [
              camera.target[0] + eyeOffset[0],
              camera.target[1] + eyeOffset[1],
              camera.target[2] + eyeOffset[2]
          ];
          
        const up = cameraRotation.apply([0, 1, 0]);
        const view = lookAt(
            eye,
            camera.target,
            up
        );

        const commandEncoder =
            device.createCommandEncoder();

        const textureView =
            context
                .getCurrentTexture()
                .createView();

        const renderPass =
            commandEncoder.beginRenderPass({

                colorAttachments: [{
                    view:
                        textureView,
                    clearValue: {
                        r: 1,
                        g: 1,
                        b: 1,
                        a: 1
                    },

                    loadOp: "clear",
                    storeOp: "store"
                }],

                depthStencilAttachment: {
                view: depthTexture.createView(),
                depthLoadOp: "clear",
                depthClearValue: 1.0,
                depthStoreOp: "store", 
            }
            });

        // SET PIPELINE
        renderPass.setPipeline(pipeline);

        // SET VERTEX BUFFER
        renderPass.setVertexBuffer(
            0,
            positionBuffer
        );

        // SET INDEX BUFFER
        renderPass.setIndexBuffer(
            indexBuffer,
            "uint32"
        );

        const model3 = translation(0, 0, 0);
        
        drawSphere(
            renderPass,
            model3,
            uniformBuffer,
            uniformBindGroup,
            view
        );

        renderPass.end();

        device.queue.submit([commandEncoder.finish()]);
        requestAnimationFrame(render);
    }
    
    // Updating the sphere instead of rendering
    updateSphere();
    requestAnimationFrame(render);
}

// FUNCTIONS!!!
function lookAt(eye, target, up)
{
    const z = normalise([
        eye[0] - target[0],
        eye[1] - target[1],
        eye[2] - target[2]
    ]);

    const x = normalise([
        up[1] * z[2] - up[2] * z[1],
        up[2] * z[0] - up[0] * z[2],
        up[0] * z[1] - up[1] * z[0]
    ]);

    const y = [
        z[1] * x[2] - z[2] * x[1],
        z[2] * x[0] - z[0] * x[2],
        z[0] * x[1] - z[1] * x[0]
    ];

    return new Float32Array([
        x[0], y[0], z[0], 0,
        x[1], y[1], z[1], 0,
        x[2], y[2], z[2], 0,
        -dot(x, eye), -dot(y, eye), -dot(z, eye), 1
    ]);
}

function dot(a, b) {
    return a[0] * b[0] +
           a[1] * b[1] +
           a[2] * b[2];
}

// PINHOLE PROJECTION
function pinhole(
    FOV_Y,
    aspect,
    near,
    far)
{
    const f =
        1 /
        Math.tan(
            FOV_Y / 2 *
            Math.PI / 180
        );


    return new Float32Array([

        f / aspect, 0, 0, 0,
        0, f, 0, 0,
        0, 0, far / (near - far), -1,
        0, 0, (near * far) / (near - far), 0
    ]);
}

// MATRIX MULTIPLICATION
function multiply(a, b)
{
    const result =
        new Float32Array(16);

    for (let col = 0; col < 4; col++) {
        for (let row = 0; row < 4; row++) {

            result[col * 4 + row] =

                a[0 * 4 + row] *
                b[col * 4 + 0]
                +
                a[1 * 4 + row] *
                b[col * 4 + 1]
                +
                a[2 * 4 + row] *
                b[col * 4 + 2]
                +
                a[3 * 4 + row] *
                b[col * 4 + 3];
        }
    }

    return result;
}

// ROTATION AROUND X & Y AXIS
function rotationX(angle)
{
    const c = Math.cos(angle);
    const s = Math.sin(angle);

    return new Float32Array([

        1, 0, 0, 0,
        0, c, s, 0,
        0, -s, c, 0,
        0, 0, 0, 1
    ]);
}

function rotationY(angle)
{
    const c = Math.cos(angle);
    const s = Math.sin(angle);

    return new Float32Array([

        c, 0, -s, 0,
        0, 1, 0, 0,
        s, 0, c, 0,
        0, 0, 0, 1
    ]);
}

// TRANSLATION
function translation(x, y, z)
{
    return new Float32Array([

        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        x, y, z, 1
    ]);
}

// Subdivision function
// Basically taken from slides

function subdivide_sphere(positions, indices) {
    const newIndices = new Uint32Array(indices.length * 4);
    const midpointCache = new Map();

    function midpointIndex(i0, i1) {
        const a = Math.min(i0, i1);
        const b = Math.max(i0, i1);
        const key = `${a},${b}`;

        if (midpointCache.has(key)) {
            return midpointCache.get(key);
        }

        const midpoint = normalise(
            add(positions[i0], positions[i1])
        );

        const index = positions.length;
        positions.push(midpoint);
        midpointCache.set(key, index);

        return index;
    }

    for (let i = 0; i < indices.length; i += 3) {
        const i0 = indices[i];
        const i1 = indices[i + 1];
        const i2 = indices[i + 2];

        const c01 = midpointIndex(i0, i1);
        const c12 = midpointIndex(i1, i2);
        const c20 = midpointIndex(i2, i0);

        newIndices.set([
            i0, c01, c20,
            c20, c01, c12,
            c12, c01, i1,
            c20, c12, i2
        ], i * 4);
    }

    return newIndices;
}

function add(a, b)
{
    return [
        a[0] + b[0],
        a[1] + b[1],
        a[2] + b[2]
    ];
}

function normalise(v)
{
    const length =
        Math.sqrt(
            v[0] * v[0] +
            v[1] * v[1] +
            v[2] * v[2]
        );

    return [
        v[0] / length,
        v[1] / length,
        v[2] / length
    ];
}

function flatten(positions)
{
    const result =
        new Float32Array(
            positions.length * 6
        );

    // Diffuse reflection coefficient:
    const kd = [0.6,0.4, 0.87];

    for (let i = 0; i < positions.length; ++i) {

        const p = positions[i];
        // Position
        result[i * 6] =
            p[0];

        result[i * 6 + 1] =
            p[1];

        result[i * 6 + 2] =
            p[2];

        // Colour
        result[i * 6 + 3] = kd[0];
        result[i * 6 + 4] = kd[1];
        result[i * 6 + 5] = kd[2];

    }

    return result;
}
